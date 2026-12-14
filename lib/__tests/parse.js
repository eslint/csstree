import assert from 'assert';
import fs from 'fs';
import { parse, generate, walk, List, toPlainObject } from '@eslint/css-tree';
import { forEachTest as forEachAstTest } from './fixture/ast.js';
import { tokenTypes, tokenNames, OffsetToLocation, TokenStream, tokenize } from '../tokenizer/index.js';

const genericTypesFixture = JSON.parse(fs.readFileSync('./fixtures/definition-syntax-match/generic.json'));
const stringifyWithNoLoc = ast => JSON.stringify(ast, (key, value) => key !== 'loc' ? value : undefined, 4);

function createParseErrorTest(name, test, options) {
    (test.skip ? it.skip : it)(`${name} ${JSON.stringify(test.source)}`, () => {
        let error;

        assert.throws(
            () => parse(test.source, options),
            (e) => {
                error = e;
                if (e instanceof parse.SyntaxError === false) {
                    return true;
                }
            },
            'Should be a CSS parse error'
        );

        assert.strictEqual(error.message, test.error);
        assert.deepStrictEqual({
            offset: error.offset,
            line: error.line,
            column: error.column
        }, test.position);
    });
}

describe('parse', () => {

    it('parses rules after a comment larger than 16 MiB', function() {
        this.timeout(10000);

        const prefix = '/*' + 'x'.repeat(2 ** 24) + '*/';
        const css = prefix + 'a{color:red}b{color:blue}';
        const ast = parse(css, {
            positions: true,
            onParseError(error) {
                throw error;
            }
        });

        assert.strictEqual(ast.children.size, 2);
        assert.strictEqual(ast.children.first.loc.start.offset, prefix.length);
        assert.strictEqual(ast.children.last.loc.end.offset, css.length);
        assert.strictEqual(generate(ast), 'a{color:red}b{color:blue}');
    });

    describe('basic', () => {
        forEachAstTest((name, test) => {
            (test.skip ? it.skip : it)(name, () => {
                const ast = parse(test.source, test.options);

                // AST should be equal
                assert.strictEqual(stringifyWithNoLoc(ast), stringifyWithNoLoc(test.ast));
            });
        });

        describe('AnPlusB', () => {
            const fixture = genericTypesFixture['<an-plus-b>'];

            fixture.valid.forEach(value => {
                it(value, () => {
                    const actual = parse(':nth-child(' + value + ')', { context: 'selector' }).children.first.children.first.nth;
                    const a = value.match(/^([+-]?)(\d+)?n/i);
                    const b = value.match(/([+-]?)\s*(\d+)$/);
                    const expected = {
                        type: 'AnPlusB',
                        a: a ? (a[1] === '-' ? '-' : '') + (a[2] || '1') : null,
                        b: b ? (b[1] === '-' ? '-' : '') + b[2] : null
                    };

                    // AST should be equal
                    assert.strictEqual(stringifyWithNoLoc(actual), stringifyWithNoLoc(expected));
                });
            });

            fixture.invalid
                .filter(value => value !== '')
                .forEach(value =>
                    it(value, () =>
                        assert.throws(
                            () => parse(':nth-child(' + value + ')', { context: 'selector' })
                        )
                    )
                );
        });

        describe('UnicodeRange', () => {
            const fixture = genericTypesFixture['<urange>'];

            fixture.valid.forEach(value => {
                it(value, () => {
                    const actual = parse(value, { context: 'value' }).children.first;
                    const expected = {
                        type: 'UnicodeRange',
                        value
                    };

                    // AST should be equal
                    assert.strictEqual(stringifyWithNoLoc(actual), stringifyWithNoLoc(expected));
                });
            });

            fixture.invalid.forEach(value => {
                it(value, () => {
                    assert.throws(() => {
                        const actual = parse(value, { context: 'value' });
                        const expected = {
                            type: 'Value',
                            children: [{
                                type: 'Raw',
                                value
                            }]
                        };

                        // AST should not be equal
                        assert.strictEqual(stringifyWithNoLoc(actual), stringifyWithNoLoc(expected));
                    });
                });
            });
        });

        describe('nested media and container conditions', () => {
            const conditions = [
                ['not ((prefers-contrast) or (forced-colors))', 'not ((prefers-contrast) or (forced-colors))'],
                ['(((prefers-contrast)))', '(((prefers-contrast)))'],
                ['(not (prefers-contrast))', '(not (prefers-contrast))'],
                ['((width > 10px) and (height: 20px))', '((width>10px) and (height:20px))'],
                ['(/* before */ (width: 10px))', '((width:10px))'],
                ['(not /* before */ (width > 10px))', '(not (width>10px))'],
                ['((calc(10px + 10px) /* before */ < width))', '((calc(10px + 10px)<width))']
            ];

            for (const atrule of ['media', 'container']) {
                for (const [condition, expected] of conditions) {
                    it(`@${atrule} ${condition}`, () => {
                        const ast = parse(`@${atrule} ${condition} { button.badged::after { background-color: red; } }`, {
                            onParseError(error) {
                                throw error;
                            }
                        });
                        const types = [];

                        walk(ast, node => types.push(node.type));
                        assert(!types.includes('Raw'));
                        assert(!types.includes('GeneralEnclosed'));
                        assert(types.includes('Condition'));
                        assert(types.includes('Feature') || types.includes('FeatureRange'));
                        assert.strictEqual(generate(ast), `@${atrule} ${expected}{button.badged::after{background-color:red}}`);
                    });
                }
            }
        });

        describe('nested container style queries', () => {
            for (const condition of [
                '(style(--theme: dark))',
                '(not style(--theme: dark))',
                '(style(--theme: dark) and (width > 10px))'
            ]) {
                it(condition, () => {
                    const ast = parse(`@container ${condition} {}`, {
                        onParseError(error) {
                            throw error;
                        }
                    });
                    const types = [];

                    walk(ast, node => types.push(node.type));
                    assert(types.includes('FeatureFunction'));
                    assert(!types.includes('GeneralEnclosed'));
                    assert.strictEqual(generate(ast), `@container ${condition.replace(' > ', '>')}{}`);
                });
            }
        });

        describe('@supports', () => {
            const invalidFeatures = [
                ['at-rule(scope)', 'scope'],
                ['at-rule(@scope extra)', '@scope extra'],
                ['at-rule()', '']
            ];

            for (const [condition, rawValue] of invalidFeatures) {
                it(`${condition} falls back to Raw`, () => {
                    const errors = [];
                    const ast = parse(`@supports ${condition} {}`, {
                        onParseError: error => errors.push(error)
                    });
                    const feature = ast.children.first.prelude.children.first.children.first;

                    assert.strictEqual(errors.length, 1);
                    assert.strictEqual(feature.type, 'FeatureFunction');
                    assert.strictEqual(feature.feature, 'at-rule');
                    assert.strictEqual(feature.value.type, 'Raw');
                    assert.strictEqual(feature.value.value, rawValue);
                    assert.strictEqual(generate(ast), `@supports ${condition}{}`);
                });
            }

            const nestedConditions = [
                ['not (not (transform-origin: 2px))', 'not (not (transform-origin:2px))'],
                ['((display: grid))', '((display:grid))'],
                ['(selector(.example))', '(selector(.example))'],
                ['(display: grid) and (not (display: inline-grid))', '(display:grid) and (not (display:inline-grid))']
            ];

            for (const [condition, expected] of nestedConditions) {
                it(`should parse nested condition ${condition}`, () => {
                    const errors = [];
                    const ast = parse(`@supports ${condition} {}`, {
                        onParseError: error => errors.push(error)
                    });

                    assert.strictEqual(errors.length, 0);
                    assert.strictEqual(generate(ast), `@supports ${expected}{}`);
                });
            }
        });

        describe('@container boolean style queries', () => {
            for (const [prelude, expected] of [
                ['style(--foo)', 'style(--foo)'],
                ['style( /**/ --foo /**/ )', 'style(--foo)'],
                ['STYLE(--foo)', 'STYLE(--foo)'],
                ['card (width > 30em) and style(--foo)', 'card (width>30em) and style(--foo)']
            ]) {
                it(prelude, () => {
                    const errors = [];
                    const ast = parse(`@container ${prelude} { .test { color: red; } }`, {
                        onParseError: error => errors.push(error)
                    });
                    const feature = ast.children.first.prelude.children.last.children.last;

                    assert.deepStrictEqual(errors, []);
                    assert.strictEqual(feature.type, 'FeatureFunction');
                    assert.strictEqual(feature.value.type, 'Identifier');
                    assert.strictEqual(feature.value.name, '--foo');
                    assert.strictEqual(generate(ast), `@container ${expected}{.test{color:red}}`);
                });
            }
        });

        describe('@container scroll-state queries', () => {
            for (const [prelude, expected] of [
                ['scroll-state(scrollable: block-start)', 'scroll-state(scrollable:block-start)'],
                ['scroll-state(scrollable: none)', 'scroll-state(scrollable:none)'],
                ['scroll-state(stuck: top)', 'scroll-state(stuck:top)'],
                ['scroll-state(snapped: both)', 'scroll-state(snapped:both)'],
                ['scroll-state(scrolled: block-end)', 'scroll-state(scrolled:block-end)'],
                ['scroll-state(stuck)', 'scroll-state(stuck)'],
                ['scroll-state( /**/ stuck /**/ : /**/ top /**/ )', 'scroll-state(stuck:top)'],
                ['SCROLL-STATE(STUCK: TOP)', 'SCROLL-STATE(STUCK:TOP)'],
                ['scroll-state((stuck: top) and (snapped: x))', 'scroll-state((stuck:top) and (snapped:x))'],
                ['scroll-state((scrollable: top) or (scrollable: bottom))', 'scroll-state((scrollable:top) or (scrollable:bottom))'],
                ['scroll-state(not (stuck: top))', 'scroll-state(not (stuck:top))'],
                ['scroll-state( /**/ not /**/ ( /**/ stuck: top /**/ ) /**/ )', 'scroll-state(not (stuck:top))'],
                ['scroll-state(((stuck: top) or (stuck: left)) and (snapped: x))', 'scroll-state(((stuck:top) or (stuck:left)) and (snapped:x))'],
                ['not scroll-state(scrollable: x)', 'not scroll-state(scrollable:x)'],
                ['scroll-state(stuck: top) or scroll-state(snapped: block)', 'scroll-state(stuck:top) or scroll-state(snapped:block)'],
                ['card scroll-state(scrollable: top) and style(color: red)', 'card scroll-state(scrollable:top) and style(color:red)'],
                ['(scroll-state(stuck: top) and (width > 30em))', '(scroll-state(stuck:top) and (width>30em))']
            ]) {
                it(prelude, () => {
                    const errors = [];
                    const ast = parse(`@container ${prelude} { .test { color: red; } }`, {
                        onParseError: error => errors.push(error)
                    });
                    const types = [];

                    walk(ast, node => types.push(node.type));
                    assert.deepStrictEqual(errors, []);
                    assert(!types.includes('Raw'));
                    assert(!types.includes('GeneralEnclosed'));
                    assert.strictEqual(generate(ast), `@container ${expected}{.test{color:red}}`);
                });
            }

            for (const [prelude, rawValue] of [
                ['scroll-state()', ''],
                ['scroll-state(stuck: top bottom)', 'stuck: top bottom']
            ]) {
                it(`${prelude} falls back to Raw`, () => {
                    const errors = [];
                    const ast = parse(`@container ${prelude} {}`, {
                        onParseError: error => errors.push(error)
                    });
                    const feature = ast.children.first.prelude.children.first.children.first;

                    assert.strictEqual(errors.length, 1);
                    assert.strictEqual(feature.type, 'FeatureFunction');
                    assert.strictEqual(feature.value.type, 'Raw');
                    assert.strictEqual(feature.value.value, rawValue);
                    assert.strictEqual(generate(ast), `@container ${prelude}{}`);
                });
            }

            for (const feature of ['stuck : top', 'stuck', 'stuck: calc(1)', 'stuck: 1 / 2']) {
                it(`location of ${feature} excludes the parentheses of scroll-state()`, () => {
                    const source = `@container scroll-state( ${feature} /**/ ) {}`;
                    const ast = parse(source, { positions: true });
                    const { loc } = ast.children.first.prelude.children.first.children.first.value;

                    assert.strictEqual(source.slice(loc.start.offset, loc.end.offset), feature);
                });
            }
        });

        describe('@container anchored queries', () => {
            for (const [prelude, expected] of [
                ['anchored(fallback: flip-block)', 'anchored(fallback:flip-block)'],
                ['anchored(fallback: none)', 'anchored(fallback:none)'],
                ['anchored(fallback: --foo)', 'anchored(fallback:--foo)'],
                ['anchored(fallback: --foo flip-inline)', 'anchored(fallback:--foo flip-inline)'],
                ['anchored(fallback: flip-block flip-inline)', 'anchored(fallback:flip-block flip-inline)'],
                ['anchored(fallback: span-left top)', 'anchored(fallback:span-left top)'],
                ['anchored(fallback: any top)', 'anchored(fallback:any top)'],
                ['anchored(fallback)', 'anchored(fallback)'],
                ['anchored( /**/ fallback /**/ : /**/ --foo /**/ flip-block /**/ )', 'anchored(fallback:--foo flip-block)'],
                ['ANCHORED(FALLBACK: FLIP-BLOCK)', 'ANCHORED(FALLBACK:FLIP-BLOCK)'],
                ['anchored((fallback: flip-block) or (fallback: --foo flip-inline))', 'anchored((fallback:flip-block) or (fallback:--foo flip-inline))'],
                ['anchored((fallback) and (fallback: top))', 'anchored((fallback) and (fallback:top))'],
                ['anchored(not (fallback: none))', 'anchored(not (fallback:none))'],
                ['anchored( /**/ not /**/ ( /**/ fallback: none /**/ ) /**/ )', 'anchored(not (fallback:none))'],
                ['anchored(((fallback: none) or (fallback: any top)) and (fallback))', 'anchored(((fallback:none) or (fallback:any top)) and (fallback))'],
                ['not anchored(fallback: none)', 'not anchored(fallback:none)'],
                ['anchored(fallback: flip-block) or scroll-state(stuck: top)', 'anchored(fallback:flip-block) or scroll-state(stuck:top)'],
                ['card anchored(fallback) and style(color: red)', 'card anchored(fallback) and style(color:red)'],
                ['(anchored(fallback: top) and (width > 30em))', '(anchored(fallback:top) and (width>30em))']
            ]) {
                it(prelude, () => {
                    const errors = [];
                    const ast = parse(`@container ${prelude} { .test { color: red; } }`, {
                        onParseError: error => errors.push(error)
                    });
                    const types = [];

                    walk(ast, node => types.push(node.type));
                    assert.deepStrictEqual(errors, []);
                    assert(!types.includes('Raw'));
                    assert(!types.includes('GeneralEnclosed'));
                    assert.strictEqual(generate(ast), `@container ${expected}{.test{color:red}}`);
                });
            }

            for (const [prelude, names] of [
                ['anchored(fallback: --foo flip-inline)', ['--foo', 'flip-inline']],
                ['anchored( fallback: span-left top /**/ )', ['span-left', 'top']],
                ['anchored((fallback: none ) or (fallback: any top))', ['none']]
            ]) {
                it(`${prelude} parses with list: false`, () => {
                    const errors = [];
                    const ast = parse(`@container ${prelude} {}`, {
                        list: false,
                        onParseError: error => errors.push(error)
                    });
                    let feature = ast.children[0].prelude.children[0].children[0].value;

                    if (feature.type === 'Condition') {
                        feature = feature.children[0];
                    }

                    assert.deepStrictEqual(errors, []);
                    assert.strictEqual(feature.type, 'Feature');
                    assert.strictEqual(feature.value.type, 'Value');
                    assert(Array.isArray(feature.value.children));
                    assert.deepStrictEqual(feature.value.children.map(node => node.name), names);
                });
            }

            it('a multi-token value is a Value', () => {
                const ast = parse('@container anchored(fallback: --foo flip-inline) {}');
                const feature = ast.children.first.prelude.children.first.children.first.value;

                assert.strictEqual(feature.type, 'Feature');
                assert.strictEqual(feature.kind, 'anchored');
                assert.strictEqual(feature.value.type, 'Value');
                assert.deepStrictEqual(feature.value.children.toArray().map(node => node.name), ['--foo', 'flip-inline']);
            });

            for (const list of [true, false]) {
                for (const [prelude, rawValue] of [
                    // an empty condition is only detected with lists for now, see #189
                    ...list ? [['anchored()', '']] : [],
                    ['anchored(fallback:)', 'fallback:'],
                    ['anchored(fallback: /**/ )', 'fallback: /**/ ']
                ]) {
                    it(`${prelude} falls back to Raw${list ? '' : ' with list: false'}`, () => {
                        const errors = [];
                        const ast = parse(`@container ${prelude} {}`, {
                            list,
                            onParseError: error => errors.push(error)
                        });
                        const atrule = list ? ast.children.first : ast.children[0];
                        const condition = list ? atrule.prelude.children.first : atrule.prelude.children[0];
                        const feature = list ? condition.children.first : condition.children[0];

                        assert.strictEqual(errors.length, 1);
                        assert.strictEqual(feature.type, 'FeatureFunction');
                        assert.strictEqual(feature.value.type, 'Raw');
                        assert.strictEqual(feature.value.value, rawValue);
                    });
                }
            }

            for (const feature of ['fallback : flip-block', 'fallback', 'fallback: --foo /**/ flip-inline']) {
                it(`location of ${feature} excludes the parentheses of anchored()`, () => {
                    const source = `@container anchored( ${feature} /**/ ) {}`;
                    const ast = parse(source, { positions: true });
                    const { loc } = ast.children.first.prelude.children.first.children.first.value;

                    assert.strictEqual(source.slice(loc.start.offset, loc.end.offset), feature);
                });
            }

            for (const [source, value] of [
                ['@container anchored(fallback: none /**/ ) {}', 'none'],
                ['@container anchored( fallback: --foo /**/ flip-inline /**/ ) {}', '--foo /**/ flip-inline'],
                ['@container anchored(( fallback: span-left top /**/ )) {}', 'span-left top']
            ]) {
                it(`location of the value in ${source} excludes trailing whitespace and comments`, () => {
                    const ast = parse(source, { positions: true });
                    let feature = ast.children.first.prelude.children.first.children.first.value;

                    if (feature.type === 'Condition') {
                        feature = feature.children.first;
                    }

                    const { loc } = feature.value;

                    assert.strictEqual(source.slice(loc.start.offset, loc.end.offset), value);
                    assert(loc.end.offset <= feature.loc.end.offset);
                });
            }

            it('location of a value ending in a function left open at the end of input runs to the end of input', () => {
                const source = '@container anchored(fallback: foo(none /**/ ';
                const ast = parse(source, { positions: true, onParseError() {} });
                const feature = ast.children.first.prelude.children.first.children.first.value;
                const fn = feature.value.children.last;

                assert.strictEqual(fn.type, 'Function');
                assert.strictEqual(source.slice(fn.loc.start.offset, fn.loc.end.offset), 'foo(none /**/ ');
                assert.strictEqual(source.slice(feature.value.loc.start.offset, feature.value.loc.end.offset), 'foo(none /**/ ');
                assert.strictEqual(source.slice(feature.loc.start.offset, feature.loc.end.offset), 'fallback: foo(none /**/ ');
            });

            it('location of a parenthesized feature includes its parentheses', () => {
                const source = '@container anchored(not ( fallback: --foo flip-inline )) {}';
                const ast = parse(source, { positions: true });
                const { loc } = ast.children.first.prelude.children.first.children.first.value.children.last;

                assert.strictEqual(source.slice(loc.start.offset, loc.end.offset), '( fallback: --foo flip-inline )');
            });
        });

        describe('@import supports()', () => {
            const conditions = [
                ['display: grid', 'Declaration', null],
                ['selector(.example)', 'Condition', ['FeatureFunction']],
                ['font-tech(color-COLRv1)', 'Condition', ['FeatureFunction']],
                ['at-rule(@scope)', 'Condition', ['FeatureFunction']],
                ['not (display: grid)', 'Condition', ['Identifier', 'SupportsDeclaration']],
                ['(display: grid)', 'Condition', ['SupportsDeclaration']]
            ];
            const typesOf = list => list.toArray().map(node => node.type);

            for (const [condition, nodeType, conditionTerms] of conditions) {
                it(condition, () => {
                    const errors = [];
                    const ast = parse(`@import url(a.css) supports(${condition});`, {
                        onParseError: error => errors.push(error)
                    });
                    const supports = ast.children.first.prelude.children.last;

                    assert.strictEqual(errors.length, 0);
                    assert.strictEqual(supports.type, 'Function');
                    assert.strictEqual(supports.name, 'supports');
                    assert.deepStrictEqual(typesOf(supports.children), [nodeType]);

                    if (conditionTerms !== null) {
                        assert.deepStrictEqual(typesOf(supports.children.first.children), conditionTerms);
                    }
                });
            }
        });
    });

    describe('context', () => {
        it('should take parse context', () => {
            assert.deepStrictEqual(parse('property: value'), {
                type: 'StyleSheet',
                loc: null,
                children: new List().appendData({
                    type: 'Raw',
                    loc: null,
                    value: 'property: value'
                })
            });

            assert.deepStrictEqual(parse('property: value', {
                context: 'declaration'
            }), {
                type: 'Declaration',
                loc: null,
                important: false,
                property: 'property',
                value: {
                    type: 'Value',
                    loc: null,
                    children: new List().appendData({
                        type: 'Identifier',
                        loc: null,
                        name: 'value'
                    })
                }
            });
        });

        it('wrong context', () => {
            assert.throws(() => {
                parse('a{}', { context: 'unknown' });
            }, /Unknown context `unknown`/);
        });
    });

    describe('list', () => {
        it('should use List for children by default', () => {
            const ast = parse('a{}');
            assert(ast.children instanceof List, 'Should be List');
        });

        it('should use List for children when list is true', () => {
            const ast = parse('a{}', { list: true });
            assert(ast.children instanceof List, 'Should be List');
        });

        it('should use Array for children when list is false', () => {
            const ast = parse('a{}', { list: false });
            assert(Array.isArray(ast.children), 'Should be Array');
        });

        it('should use the helper to create a list', () => {
            const code = [
                '@layer a, b', // LayerList
                'a, b, c {}', // SelectorList
                '[ATTRIBUTE] {', // readSequence, Block
                '   property: var(--custom-property)', // VAR
                '   & {}', // DeclarationList
                '}',
                'a:nth-child(2) {}', // PseudoClassSelector
                'custom-element::part(foo) {}', // PseudoElementSelector
                '*:lang(en-US) {}', // lang
                '@import "url" layer(a) supports(condition) print, screen', // Import
                '@media screen and print {}' // MediaQueryList, Condition
            ].join('\n');
            const array = parse(code, { list: false });
            const list = parse(code);

            assert.deepStrictEqual(array, toPlainObject(list));
        });

        it('should use the helper to create a list with a single node', () => {
            const code = [
                '@layer only;',
                '@media screen {}',
                '@page wide {}',
                '@scope (scope root) to (scope limit) {}',
                '@supports (display: flex) {}',
                'foo { bar: expression(qux) }',
                '@media (foo(bar)) {}' // GeneralEnclosed
            ].join('\n');
            const array = parse(code, { list: false });
            const list = parse(code);

            assert.deepStrictEqual(array, toPlainObject(list));
        });

        it('should use the helper to get the first node', () => {
            let error = null;
            parse('a, {}', {
                list: false,
                onParseError(parseError) {
                    error = parseError;
                }
            });
            assert.strictEqual(error?.message, 'Selector is expected');
        });

        it('should use the helper to get the last node', () => {
            const code = [
                'a b {',                 // Selector combinator
                '   value: 2 + 1 - 0;', // Addition / Subtraction
                '}'
            ].join('\n');
            const array = parse(code, { list: false });
            const list = parse(code);

            assert.deepStrictEqual(array, toPlainObject(list));
        });

        it('should use the helper to check for an empty list for conditions', () => {
            let error = null;
            parse('@media () {}', {
                list: false,
                onParseError(parseError) {
                    error = parseError;
                }
            });
            assert.strictEqual(error?.message, 'Condition is expected');
        });

        it('should use the helper to create whitespace when the custom property fallback is empty', () => {
            const code = 'var(--prop, )';
            const value = parse(code, { list: false, context: 'value', parseCustomProperty: true });
            const [varFn] = value.children;

            assert.strictEqual(varFn.children.length, 3);
            assert.strictEqual(varFn.children[2].type, 'Value');
            assert.strictEqual(varFn.children[2].children[0].type, 'WhiteSpace');
        });

        it('should use the helper to create whitespace when the custom property value is empty', () => {
            const code = '--prop: ';
            const declaration = parse(code, { list: false, context: 'declaration', parseCustomProperty: true });

            assert.strictEqual(declaration.value.children.length, 1);
            assert.strictEqual(declaration.value.children[0].type, 'WhiteSpace');
        });
    });

    it('should call onParseError when handler is passed', () => {
        const errors = [];
        const ast = parse('{a: 1!; foo; b: 2}', {
            context: 'block',
            onParseError: (error, fallbackNode) => errors.push({ error, fallbackNode })
        });

        assert.strictEqual(ast.children.size, 3);
        assert.strictEqual(errors.length, 2);
        assert.strictEqual(errors[0].error.message, 'Identifier is expected');
        assert.strictEqual(errors[0].fallbackNode.value, 'a: 1!;');
        assert.strictEqual(errors[1].error.message, 'Colon is expected');
        assert.strictEqual(errors[1].fallbackNode.value, 'foo;');
    });

    describe('errors', () => {
        const throwOnParseErrorOptions = {
            onParseError: e => {
                throw e;
            }
        };

        forEachAstTest((name, test) => {
            createParseErrorTest(name, test, {
                ...test.options,
                positions: false
            });
            createParseErrorTest(name + ' (with positions)', test, {
                ...test.options,
                positions: true
            });
        }, true);

        it('formattedMessage', () => {
            assert.throws(
                () => parse('/**/\n.\nfoo', throwOnParseErrorOptions),
                (e) => {
                    assert.strictEqual(e.formattedMessage,
                        'Parse error: Identifier is expected\n' +
                        '    1 |/**/\n' +
                        '    2 |.\n' +
                        '--------^\n' +
                        '    3 |foo'
                    );
                    assert.strictEqual(e.sourceFragment(),
                        '    2 |.\n' +
                        '--------^'
                    );
                    assert.strictEqual(e.sourceFragment(3),
                        '    1 |/**/\n' +
                        '    2 |.\n' +
                        '--------^\n' +
                        '    3 |foo'
                    );

                    return true;
                }
            );
        });

        it('formattedMessage at eof', () => {
            assert.throws(
                () => parse('.', throwOnParseErrorOptions),
                (e) => {
                    assert.strictEqual(e.formattedMessage,
                        'Parse error: Identifier is expected\n' +
                        '    1 |.\n' +
                        '--------^'
                    );

                    return true;
                }
            );
        });

        it('formattedMessage (windows new lines)', () => {
            assert.throws(
                () => parse('/**/\r\n.\r\nfoo', throwOnParseErrorOptions),
                (e) => {
                    assert.strictEqual(e.formattedMessage,
                        'Parse error: Identifier is expected\n' +
                        '    1 |/**/\n' +
                        '    2 |.\n' +
                        '--------^\n' +
                        '    3 |foo'
                    );
                    assert.strictEqual(e.sourceFragment(),
                        '    2 |.\n' +
                        '--------^'
                    );
                    assert.strictEqual(e.sourceFragment(3),
                        '    1 |/**/\n' +
                        '    2 |.\n' +
                        '--------^\n' +
                        '    3 |foo'
                    );

                    return true;
                }
            );
        });

        it('formattedMessage with tabs', () => {
            assert.throws(() => {
                parse('a {\n\tb:\tc#\t\n}', throwOnParseErrorOptions);
            }, function(e) {
                assert.strictEqual(e.formattedMessage,
                    'Parse error: Hex or identifier is expected\n' +
                    '    1 |a {\n' +
                    '    2 |    b:    c#    \n' +
                    '-------------------^\n' +
                    '    3 |}'
                );

                return true;
            });
        });

        it('formattedMessage for source with long lines', () => {
            assert.throws(
                () => parse(
                    '/*' + '1234567890'.repeat(20) + '*/\n' +
                    ' '.repeat(117) + '.\n' +
                    'foo\n' +
                    ' '.repeat(120) + 'bar',
                    throwOnParseErrorOptions
                ),
                (e) => {
                    assert.strictEqual(e.formattedMessage,
                        'Parse error: Identifier is expected\n' +
                        '    1 |…12345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678…\n' +
                        '    2 |…                                                       .\n' +
                        '----------------------------------------------------------------^\n' +
                        '    3 |\n' +
                        '    4 |…                                                          bar'
                    );

                    return true;
                }
            );
        });

        it('with custom offset/line/column', () => {
            assert.throws(
                () => parse(
                    '#.classname\n\n\n',
                    { context: 'selector', positions: true, offset: 10, line: 10, column: 10 }
                ),
                (e) => {
                    assert.strictEqual(e.formattedMessage,
                        'Parse error: Name is expected\n' +
                        '   10 |         #.classname\n' +
                        '-----------------^'
                    );
                    assert.deepStrictEqual({
                        source: '#.classname\n\n\n',
                        offset: 11,
                        line: 10,
                        column: 11
                    }, {
                        source: e.source,
                        offset: e.offset,
                        line: e.line,
                        column: e.column
                    });

                    return true;
                }
            );
        });
    });

    describe('onComment', () => {
        const source = '/*123*/.foo[a=/* 234 */] {\n  color: red; /* 345*/\n  background: url(/*456*/foo);\n} /*567*';

        it('with no locations', () => {
            const actual = [];
            parse(source, {
                onComment(value, loc) {
                    actual.push({ value, loc });
                }
            });

            assert.deepStrictEqual(actual, [
                { value: '123', loc: null },
                { value: ' 234 ', loc: null },
                { value: ' 345', loc: null },
                { value: '567*', loc: null }
            ]);
        });

        it('with locations', () => {
            const actual = [];
            const offsetToPos = offset => {
                const lines = source.slice(0, offset).split('\n');
                return {
                    offset,
                    line: lines.length,
                    column: lines.pop().length + 1
                };
            };
            const loc = (start, end) => {
                return {
                    source: 'test.css',
                    start: offsetToPos(start),
                    end: offsetToPos(end)
                };
            };

            parse(source, {
                filename: 'test.css',
                positions: true,
                onComment(value, loc) {
                    actual.push({ value, loc });
                }
            });

            assert.deepStrictEqual(actual, [
                { value: '123', loc: loc(0, 7) },
                { value: ' 234 ', loc: loc(14, 23) },
                { value: ' 345', loc: loc(41, 49) },
                { value: '567*', loc: loc(83, 89) }
            ]);
        });
    });

    describe('onToken', () => {
        const source = '/*123*/.foo[a=/* 234 */] {\n  color: red;} /*567*';
        const expected = [
            { type: tokenTypes.Comment, start: 0, end: 7 },
            { type: tokenTypes.Delim, start: 7, end: 8 },
            { type: tokenTypes.Ident, start: 8, end: 11 },
            { type: tokenTypes.LeftSquareBracket, start: 11, end: 12 },
            { type: tokenTypes.Ident, start: 12, end: 13 },
            { type: tokenTypes.Delim, start: 13, end: 14 },
            { type: tokenTypes.Comment, start: 14, end: 23 },
            { type: tokenTypes.RightSquareBracket, start: 23, end: 24 },
            { type: tokenTypes.WhiteSpace, start: 24, end: 25 },
            { type: tokenTypes.LeftCurlyBracket, start: 25, end: 26 },
            { type: tokenTypes.WhiteSpace, start: 26, end: 29 },
            { type: tokenTypes.Ident, start: 29, end: 34 },
            { type: tokenTypes.Colon, start: 34, end: 35 },
            { type: tokenTypes.WhiteSpace, start: 35, end: 36 },
            { type: tokenTypes.Ident, start: 36, end: 39 },
            { type: tokenTypes.Semicolon, start: 39, end: 40 },
            { type: tokenTypes.RightCurlyBracket, start: 40, end: 41 },
            { type: tokenTypes.WhiteSpace, start: 41, end: 42 },
            { type: tokenTypes.Comment, start: 42, end: 48 }
        ];

        it('as function', () => {
            const actual = [];
            parse(source, {
                onToken(type, start, end, index) {
                    actual.push({ type, start, end, index });
                }
            });

            assert.deepStrictEqual(actual, expected.map((token, index) => ({
                index,
                ...token
            })));
        });

        it('as function with API', () => {
            const filename = 'test.css';
            const offsetToLocation = new OffsetToLocation(source);
            const tokenStream = new TokenStream(source, tokenize);
            const actual = [];

            parse(source, {
                filename,
                onToken(type, start, end, index) {
                    actual.push({
                        index,
                        filename: this.filename,
                        source: this.source,
                        tokenCount: this.tokenCount,
                        type: this.getTokenType(index),
                        typeName: this.getTokenTypeName(index),
                        isBlockOpenerTokenType: this.isBlockOpenerTokenType(type),
                        isBlockCloserTokenType: this.isBlockCloserTokenType(type),
                        balance: this.balance[index],
                        blockTokenPairIndex: this.getBlockTokenPairIndex(index),
                        start: this.getTokenStart(index),
                        end: this.getTokenEnd(index),
                        value: this.getTokenValue(index),
                        substring: this.substring(start, end),
                        location: this.getLocation(start),
                        rangeLocation: this.getRangeLocation(start, end)
                    });
                }
            });

            assert.deepStrictEqual(actual, expected.map((token, index) => ({
                index,
                filename,
                source,
                tokenCount: tokenStream.tokenCount,
                typeName: tokenNames[token.type],
                isBlockOpenerTokenType: [tokenTypes.Function, tokenTypes.LeftParenthesis, tokenTypes.LeftSquareBracket, tokenTypes.LeftCurlyBracket].includes(token.type),
                isBlockCloserTokenType: [tokenTypes.RightParenthesis, tokenTypes.RightSquareBracket, tokenTypes.RightCurlyBracket].includes(token.type),
                balance: tokenStream.balance[index],
                blockTokenPairIndex: tokenStream.getBlockTokenPairIndex(index),
                value: source.substring(token.start, token.end),
                substring: source.substring(token.start, token.end),
                location: offsetToLocation.getLocation(token.start, filename),
                rangeLocation: offsetToLocation.getLocationRange(token.start, token.end, filename),
                ...token
            })));
        });

        it('as array', () => {
            const actual = [];
            parse(source, {
                onToken: actual
            });

            assert.deepStrictEqual(actual, expected);
        });

    });

    describe('positions', () => {
        it('should start with line 1 column 1 by default', () => {
            const positions = [];
            const ast = parse('.foo.bar {\n  property: value 123 123.4 .123 123px 99% #fff url( a ) / var( --a ), "test" \'test\';\n}', {
                positions: true
            });

            walk(ast, node => {
                if (node.loc) {
                    positions.push([
                        node.loc.start.offset,
                        node.loc.start.line,
                        node.loc.start.column,
                        node.type
                    ]);
                }
            });

            assert.deepStrictEqual(positions, [
                [0, 1, 1, 'StyleSheet'],
                [0, 1, 1, 'Rule'],
                [0, 1, 1, 'SelectorList'],
                [0, 1, 1, 'Selector'],
                [0, 1, 1, 'ClassSelector'],
                [4, 1, 5, 'ClassSelector'],
                [9, 1, 10, 'Block'],
                [13, 2, 3, 'Declaration'],
                [23, 2, 13, 'Value'],
                [23, 2, 13, 'Identifier'],
                [29, 2, 19, 'Number'],
                [33, 2, 23, 'Number'],
                [39, 2, 29, 'Number'],
                [44, 2, 34, 'Dimension'],
                [50, 2, 40, 'Percentage'],
                [54, 2, 44, 'Hash'],
                [59, 2, 49, 'Url'],
                [68, 2, 58, 'Operator'],
                [70, 2, 60, 'Function'],
                [75, 2, 65, 'Identifier'],
                [80, 2, 70, 'Operator'],
                [82, 2, 72, 'String'],
                [89, 2, 79, 'String']
            ]);
        });

        it('should start with specified offset, line and column', () => {
            const positions = [];
            const ast = parse('.foo.bar {\n  property: value 123 123.4 .123 123px 99% #fff url( a ) / var( --a ), "test" \'test\';\n}', {
                positions: true,
                offset: 100,
                line: 3,
                column: 5
            });

            walk(ast, node => {
                if (node.loc) {
                    positions.push([
                        node.loc.start.offset,
                        node.loc.start.line,
                        node.loc.start.column,
                        node.type
                    ]);
                }
            });

            assert.deepStrictEqual(positions, [
                [100, 3, 5, 'StyleSheet'],
                [100, 3, 5, 'Rule'],
                [100, 3, 5, 'SelectorList'],
                [100, 3, 5, 'Selector'],
                [100, 3, 5, 'ClassSelector'],
                [104, 3, 9, 'ClassSelector'],
                [109, 3, 14, 'Block'],
                [113, 4, 3, 'Declaration'],
                [123, 4, 13, 'Value'],
                [123, 4, 13, 'Identifier'],
                [129, 4, 19, 'Number'],
                [133, 4, 23, 'Number'],
                [139, 4, 29, 'Number'],
                [144, 4, 34, 'Dimension'],
                [150, 4, 40, 'Percentage'],
                [154, 4, 44, 'Hash'],
                [159, 4, 49, 'Url'],
                [168, 4, 58, 'Operator'],
                [170, 4, 60, 'Function'],
                [175, 4, 65, 'Identifier'],
                [180, 4, 70, 'Operator'],
                [182, 4, 72, 'String'],
                [189, 4, 79, 'String']
            ]);
        });
    });

    describe('browser hacks', () => {
        it('should parse *property as Declaration (browser hack)', () => {
            const css = 'html { *zoom: 1; }';
            const ast = parse(css);
            const declaration = ast.children.first.block.children.first;

            assert.strictEqual(declaration.type, 'Declaration');
            assert.strictEqual(declaration.property, '*zoom');
        });

        it('should parse other hack prefixes as Declaration', () => {
            // Test common browser hacks that don't conflict with selector syntax
            const hacks = ['*zoom', '$color', '+width', '&margin'];

            hacks.forEach(property => {
                const css = `.test { ${property}: value; }`;
                const ast = parse(css);
                const declaration = ast.children.first.block.children.first;

                assert.strictEqual(declaration.type, 'Declaration', `${property} should be parsed as Declaration`);
                assert.strictEqual(declaration.property, property);
            });
        });

        it('should parse * followed by space as nested rule selector', () => {
            const css = 'html { * { color: red; } }';
            const ast = parse(css);
            const rule = ast.children.first.block.children.first;

            assert.strictEqual(rule.type, 'Rule');
            assert.strictEqual(rule.prelude.type, 'SelectorList');
        });

        it('should parse * followed by space and ident as nested rule with descendant selector', () => {
            const css = 'html { * foo { color: red; } }';
            const ast = parse(css);
            const rule = ast.children.first.block.children.first;

            assert.strictEqual(rule.type, 'Rule');
            assert.strictEqual(rule.prelude.type, 'SelectorList');

            const selector = rule.prelude.children.first;
            assert.strictEqual(selector.children.toArray().length, 3); // *, combinator, foo
        });
    });

    describe('selector validation', () => {
        it('should throw error for *ident without whitespace in selector context', () => {
            assert.throws(
                () => parse('*foo', { context: 'selector' }),
                (e) => {
                    return e.message.includes('Whitespace is required between universal selector and type selector');
                }
            );
        });

        it('should allow * followed by whitespace and ident', () => {
            const ast = parse('* foo', { context: 'selector' });
            assert.strictEqual(ast.type, 'Selector');
            assert.strictEqual(ast.children.toArray().length, 3); // *, combinator, foo
        });

        it('should allow * followed by pseudo-class without whitespace', () => {
            const ast = parse('*:hover', { context: 'selector' });
            assert.strictEqual(ast.type, 'Selector');
        });

        it('should allow * followed by class without whitespace', () => {
            const ast = parse('*.foo', { context: 'selector' });
            assert.strictEqual(ast.type, 'Selector');
        });

        it('should allow * followed by attribute without whitespace', () => {
            const ast = parse('*[attr]', { context: 'selector' });
            assert.strictEqual(ast.type, 'Selector');
        });

        it('should allow * followed by id without whitespace', () => {
            const ast = parse('*#id', { context: 'selector' });
            assert.strictEqual(ast.type, 'Selector');
        });

        it('should throw error for *ident in rule prelude', () => {
            const css = '*foo { color: red; }';
            const ast = parse(css);
            const rule = ast.children.first;

            // When selector parsing fails, it falls back to Raw
            assert.strictEqual(rule.prelude.type, 'Raw');
        });
    });
});
