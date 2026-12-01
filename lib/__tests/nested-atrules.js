import assert from 'assert';
import { parse, generate } from '@eslint/css-tree';

describe('Nested at-rules', () => {
    const atrules = [
        '@supports (display: grid)',
        '@container (width > 10px)',
        '@scope (.root)',
        '@starting-style'
    ];

    function parseStrict(css) {
        return parse(css, {
            onParseError(error) {
                throw error;
            }
        });
    }

    for (const atrule of atrules) {
        describe(atrule, () => {
            it('parses style rules at the top level', () => {
                const ast = parseStrict(`${atrule} { .b { color: red; } }`);
                const rule = ast.children.first.block.children.first;

                assert.strictEqual(rule.type, 'Rule');
                assert.strictEqual(generate(rule), '.b{color:red}');
            });

            it('parses declarations and style rules inside a style rule', () => {
                const ast = parseStrict(`.a {
                    ${atrule} {
                        display: grid;
                        .b { color: red; }
                        color: blue;
                    }
                }`);
                const block = ast.children.first.block.children.first.block;

                assert.deepStrictEqual(
                    block.children.toArray().map(node => node.type),
                    ['Declaration', 'Rule', 'Declaration']
                );
                assert.strictEqual(generate(block), '{display:grid;.b{color:red}color:blue}');
            });

            for (const innerAtrule of atrules) {
                it(`preserves nested rules through ${innerAtrule}`, () => {
                    const ast = parseStrict(`.a { ${atrule} { ${innerAtrule} { .b { color: red; } } } }`);
                    const outer = ast.children.first.block.children.first;
                    const inner = outer.block.children.first;
                    const rule = inner.block.children.first;

                    assert.strictEqual(inner.type, 'Atrule');
                    assert.strictEqual(rule.type, 'Rule');
                    assert.strictEqual(generate(rule), '.b{color:red}');
                });
            }
        });
    }
});
