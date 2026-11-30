import assert from 'assert';
import { TokenStream, tokenize, tokenNames } from '@eslint/css-tree';
import * as fixture from './fixture/tokenize.js';

describe('tokenize/stream', () => {
    const createStream = source => new TokenStream(source, tokenize);
    const css = '.test\n{\n  prop: url(foo/bar.jpg) url( a\\(\\33 \\).\\ \\"\\\'test ) calc(1 + 1) \\x \\aa ;\n}<!--<-->\\\n';
    const tokens = [
        { type: 'delim-token', chunk: '.', balance: 31 },
        { type: 'ident-token', chunk: 'test', balance: 31 },
        { type: 'whitespace-token', chunk: '\n', balance: 31 },
        { type: '{-token', chunk: '{', balance: 25 },
        { type: 'whitespace-token', chunk: '\n  ', balance: 25 },
        { type: 'ident-token', chunk: 'prop', balance: 25 },
        { type: 'colon-token', chunk: ':', balance: 25 },
        { type: 'whitespace-token', chunk: ' ', balance: 25 },
        { type: 'url-token', chunk: 'url(foo/bar.jpg)', balance: 25 },
        { type: 'whitespace-token', chunk: ' ', balance: 25 },
        { type: 'url-token', chunk: 'url( a\\(\\33 \\).\\ \\"\\\'test )', balance: 25 },
        { type: 'whitespace-token', chunk: ' ', balance: 25 },
        { type: 'function-token', chunk: 'calc(', balance: 18 },
        { type: 'number-token', chunk: '1', balance: 18 },
        { type: 'whitespace-token', chunk: ' ', balance: 18 },
        { type: 'delim-token', chunk: '+', balance: 18 },
        { type: 'whitespace-token', chunk: ' ', balance: 18 },
        { type: 'number-token', chunk: '1', balance: 18 },
        { type: ')-token', chunk: ')', balance: 12 },
        { type: 'whitespace-token', chunk: ' ', balance: 25 },
        { type: 'ident-token', chunk: '\\x', balance: 25 },
        { type: 'whitespace-token', chunk: ' ', balance: 25 },
        { type: 'ident-token', chunk: '\\aa ', balance: 25 },
        { type: 'semicolon-token', chunk: ';', balance: 25 },
        { type: 'whitespace-token', chunk: '\n', balance: 25 },
        { type: '}-token', chunk: '}', balance: 3 },
        { type: 'CDO-token', chunk: '<!--', balance: 31 },
        { type: 'delim-token', chunk: '<', balance: 31 },
        { type: 'CDC-token', chunk: '-->', balance: 31 },
        { type: 'delim-token', chunk: '\\', balance: 31 },
        { type: 'whitespace-token', chunk: '\n', balance: 31 }
    ];
    const dump = tokens.map(({ type, chunk, balance }, idx) => ({
        idx,
        type,
        chunk,
        balance
    }));
    const types = tokens.map(token => token.type);
    const start = tokens.map(function(token) {
        const start = this.offset;
        this.offset += token.chunk.length;
        return start;
    }, { offset: 0 });
    const end = tokens.map(function(token) {
        this.offset += token.chunk.length;
        return this.offset;
    }, { offset: 0 });

    it('edge case: no arguments', () => {
        const stream = createStream();

        assert.strictEqual(stream.eof, true);
        assert.strictEqual(stream.tokenType, 0);
        assert.strictEqual(stream.source, '');
    });

    it('edge case: empty input', () => {
        const stream = createStream('');

        assert.strictEqual(stream.eof, true);
        assert.strictEqual(stream.tokenType, 0);
        assert.strictEqual(stream.source, '');
    });

    it('should convert input to string', () => {
        const stream = createStream({
            toString() {
                return css;
            }
        });

        assert.strictEqual(stream.source, css);
    });

    it('should accept a Buffer', () => {
        const stream = createStream(Buffer.from(css));

        assert.strictEqual(stream.source, css);
    });

    it('dump()', () => {
        const stream = createStream(css);

        assert.deepStrictEqual(stream.dump(), dump);
    });

    it('next() types', () => {
        const stream = createStream(css);
        const actual = [];

        while (!stream.eof) {
            actual.push(tokenNames[stream.tokenType]);
            stream.next();
        }

        assert.deepStrictEqual(actual, types);
    });

    it('next() start', () => {
        const stream = createStream(css);
        const actual = [];

        while (!stream.eof) {
            actual.push(stream.tokenStart);
            stream.next();
        }

        assert.deepStrictEqual(actual, start);
    });

    it('next() end', () => {
        const stream = createStream(css);
        const actual = [];

        while (!stream.eof) {
            actual.push(stream.tokenEnd);
            stream.next();
        }

        assert.deepStrictEqual(actual, end);
    });

    it('skip()', () => {
        const stream = createStream(css);
        const targetTokens = tokens.filter(token =>
            token.type === 'ident-token' || token.type === 'delim-token'
        );
        const actual = targetTokens
            .map(function(token, idx, idents) {
                return idx ? tokens.indexOf(token) - tokens.indexOf(idents[idx - 1]) : tokens.indexOf(token);
            })
            .map(function(skip) {
                stream.skip(skip);
                return tokenNames[stream.tokenType];
            });

        assert.strictEqual(actual.length, 8); // 4 x Indentifier + 4 x delim-token
        assert.deepStrictEqual(actual, targetTokens.map(token => token.type));
    });

    it('skip() to end', () => {
        const stream = createStream(css);

        stream.skip(tokens.length);

        assert.strictEqual(stream.eof, true);
    });

    describe('getBlockTokenPairIndex()', () => {
        it('all blocks closed', () => {
            const stream = createStream('start fn({[()]}) end');
            const actual = [];

            stream.forEachToken((type, start, end, index) => {
                actual.push(stream.getBlockTokenPairIndex(index));
            });

            assert.deepStrictEqual(actual, [-1, -1, 9, 8, 7, 6, 5, 4, 3, 2, -1, -1]);
        });

        it('non-closed blocks', () => {
            const stream = createStream('start fn(]}()[{)');
            const actual = [];

            stream.forEachToken((type, start, end, index) => {
                actual.push(stream.getBlockTokenPairIndex(index));
            });

            assert.deepStrictEqual(actual, [-1, -1, -1, -1, -1, 6, 5, -1, -1, -1]);
        });
    });

    describe('Raw', () => {
        const LEFTCURLYBRACKET = 0x007B; // U+007B LEFT CURLY BRACKET ({)
        const SEMICOLON = 0x003B;        // U+003B SEMICOLON (;)
        const leftCurlyBracket = code => code === LEFTCURLYBRACKET ? 1 : 0;
        const semicolonIncluded = code => code === SEMICOLON ? 2 : 0;
        /* eslint-disable key-spacing */
        const tests = [
            {
                source: '? { }',
                start:  '^',
                skip:   '^',
                mode: leftCurlyBracket,
                expected: '? '
            },
            {
                // issues #56
                source: 'div { }',
                start:  '^',
                skip:   '^',
                mode: leftCurlyBracket,
                expected: 'div '
            },
            {
                source: 'foo(bar(1)(2)(3[{}])(4{}){}(5))',
                start:  '             ^',
                skip:   '             ^',
                mode: leftCurlyBracket,
                expected: '(3[{}])(4{})'
            },
            {
                source: 'foo(bar(1) (2) (3[{}]) (4{}) {} (5))',
                start:  '               ^',
                skip:   '                ^',
                mode: leftCurlyBracket,
                expected: '(3[{}]) (4{}) '
            },
            {
                source: 'func(a func(;))',
                start:  '     ^',
                skip:   '       ^',
                mode: semicolonIncluded,
                expected: 'a func(;)'
            },
            {
                source: 'func(a func(;))',
                start:  '     ^',
                skip:   '            ^',
                mode: semicolonIncluded,
                expected: 'a func(;)'
            },
            {
                source: 'func(a func(;); b)',
                start:  '     ^',
                skip:   '       ^',
                mode: semicolonIncluded,
                expected: 'a func(;);'
            },
            {
                source: 'func()',
                start:  '     ^',
                skip:   '     ^',
                mode: null,
                expected: ''
            },
            {
                source: 'func([{}])',
                start:  '      ^',
                skip:   '       ^',
                mode: null,
                expected: '{}'
            },
            {
                source: 'func([{})',
                start:  '     ^',
                skip:   '      ^',
                mode: null,
                expected: '[{})'
            },
            {
                source: 'func(1, 2, 3) {}',
                start:  '^',
                skip:   '      ^',
                mode: null,
                expected: 'func(1, 2, 3) {}'
            }
        ];
        /* eslint-enable key-spacing */

        tests.forEach(function(test, idx) {
            it('testcase#' + idx, () => {
                const stream = createStream(test.source, tokenize);
                const startOffset = test.start.indexOf('^');
                const skipToOffset = test.skip.indexOf('^');
                let startToken = stream.tokenIndex;

                while (stream.tokenStart < startOffset) {
                    stream.next();
                    startToken = stream.tokenIndex;
                }

                while (stream.tokenStart < skipToOffset) {
                    stream.next();
                }

                stream.skipUntilBalanced(startToken, test.mode || (() => 0));
                assert.strictEqual(
                    stream.source.substring(startOffset, stream.tokenStart),
                    test.expected
                );
            });
        });
    });

    it('dynamic buffer', () => {
        const bufferSize = createStream(css, tokenize).offsetAndType.length + 10;
        const stream = createStream('.'.repeat(bufferSize), tokenize);
        let count = 0;

        while (!stream.eof) {
            count++;
            stream.next();
        }

        assert.strictEqual(count, bufferSize);
        assert(stream.offsetAndType.length >= bufferSize);
    });

    it('allocates buffers by token count for large comments', () => {
        const stream = createStream('/*' + 'x'.repeat(1024 * 1024) + '*/a{}');
        const initialCapacity = createStream('').offsetAndType.length;

        assert.strictEqual(stream.offsetAndType.length, initialCapacity);
        assert.strictEqual(stream.balance.length, initialCapacity);
        assert.strictEqual(stream.getTokenEnd(0), stream.source.length - 3);
        assert.strictEqual(stream.getBlockTokenPairIndex(2), 3);
    });

    it('preserves nested blocks when buffers grow repeatedly', () => {
        const initialCapacity = createStream('').offsetAndType.length;
        const repetitions = Math.ceil(initialCapacity / 6) * 3;
        const stream = createStream('([{}])'.repeat(repetitions));
        const pattern = createStream('([{}])');

        for (let i = 0; i < stream.tokenCount; i++) {
            const base = i - i % 6;
            assert.strictEqual(stream.getTokenType(i), pattern.getTokenType(i % 6));
            assert.strictEqual(stream.getTokenStart(i), i);
            assert.strictEqual(stream.getTokenEnd(i), i + 1);
            assert.strictEqual(stream.getBlockTokenPairIndex(i), base + 5 - i % 6);
        }

        assert.strictEqual(stream.balance[stream.tokenCount], stream.tokenCount);
        assert.strictEqual(stream.getTokenEnd(stream.tokenCount), stream.source.length);
    });

    it('reserves an EOF entry when tokens fill a buffer', () => {
        const capacity = createStream('').offsetAndType.length;
        const stream = createStream('.'.repeat(capacity));

        assert.strictEqual(stream.tokenCount, capacity);
        assert.strictEqual(stream.getTokenEnd(capacity), capacity);
        assert.strictEqual(stream.balance[capacity], capacity);
    });

    it('ignores old tokens at the root balance index when reusing buffers', () => {
        const stream = createStream('....(');
        const offsetAndType = stream.offsetAndType;

        stream.setSource('()))', tokenize);

        assert.strictEqual(stream.offsetAndType, offsetAndType);
        assert.deepStrictEqual(Array.from(stream.balance.slice(0, 5)), [1, 0, 4, 4, 4]);
    });

    it('preserves offsets and token types beyond 16 MiB', function() {
        this.timeout(10000);

        const source = '/*' + 'x'.repeat(2 ** 24 - 3) + '*/a{b:(c[d]);}';
        const expected = [];
        tokenize(source, (type, start, end) => expected.push({ type, start, end }));
        const stream = createStream(source);
        const actual = [];

        stream.forEachToken((type, start, end) => actual.push({ type, start, end }));
        assert.deepStrictEqual(actual, expected);

        for (let i = 0; i < expected.length; i++) {
            assert.strictEqual(stream.getTokenType(i), expected[i].type);
            assert.strictEqual(stream.getTokenStart(i), expected[i].start);
            assert.strictEqual(stream.getTokenEnd(i), expected[i].end);
            assert.strictEqual(stream.lookupType(i), expected[i].type);
        }

        assert.strictEqual(stream.lookupOffset(1), expected[1].start);
        assert.strictEqual(stream.lookupTypeNonSC(0), expected[1].type);
        assert.strictEqual(stream.lookupOffsetNonSC(0), 1);
        assert.strictEqual(stream.lookupValue(1, 'a'), true);
        assert.strictEqual(stream.getTokenStart(expected.length), source.length);
        assert.strictEqual(stream.getTokenEnd(expected.length), source.length);
        assert.strictEqual(stream.getBlockTokenPairIndex(2), expected.length - 1);
        stream.skip(1);
        stream.skipUntilBalanced(1, () => 0);
        assert.strictEqual(stream.eof, true);
        assert.strictEqual(stream.tokenStart, source.length);
    });

    it('updates only the used entries of a reused balance buffer', () => {
        const stream = createStream('a'.repeat(100));
        const balance = stream.balance;
        balance[2] = 9;
        balance[10] = 123;

        stream.setSource('()', tokenize);

        assert.strictEqual(stream.balance, balance);
        assert.deepStrictEqual(Array.from(balance.slice(0, 3)), [1, 0, 2]);
        assert.strictEqual(balance[10], 123);
    });

    it('rejects source lengths that cannot fit in a token offset', () => {
        const stream = createStream('a');

        assert.throws(() => stream.setSource('x'.repeat(2 ** 27), tokenize), RangeError);
        assert.strictEqual(stream.source, 'a');
    });

    describe('bad-url escapes', () => {
        const collect = source => {
            const actual = [];
            tokenize(source, (type, start, end) => actual.push({ type: tokenNames[type], start, end }));
            return actual;
        };

        it('keeps the end offset within the source for an unterminated bad URL ending with an escape', () => {
            const source = 'url(a"\\g';

            assert.deepStrictEqual(collect(source), [
                { type: 'bad-url-token', start: 0, end: source.length }
            ]);
        });

        it('does not skip the code point after an escape in a bad URL', () => {
            assert.deepStrictEqual(collect('url(a"\\g) b'), [
                { type: 'bad-url-token', start: 0, end: 9 },
                { type: 'whitespace-token', start: 9, end: 10 },
                { type: 'ident-token', start: 10, end: 11 }
            ]);
        });

        it('does not skip the code point after a hex escape in a bad URL', () => {
            assert.deepStrictEqual(collect('url(a"\\41 ) b'), [
                { type: 'bad-url-token', start: 0, end: 11 },
                { type: 'whitespace-token', start: 11, end: 12 },
                { type: 'ident-token', start: 12, end: 13 }
            ]);
        });

        it('keeps the bad URL end offset and type intact in a token stream', () => {
            const source = 'url(a"\\g';
            const stream = createStream(source);

            assert.strictEqual(tokenNames[stream.getTokenType(0)], 'bad-url-token');
            assert.strictEqual(stream.getTokenEnd(0), source.length);
        });
    });

    describe('values', () => {
        ['valid', 'invalid'].forEach(testType => {
            fixture.forEachTest(testType, (name, value, expected) => {
                it(name, () => {
                    const actual = [];

                    tokenize(value, (type, start, end) => actual.push({
                        type: tokenNames[type],
                        chunk: value.substring(start, end)
                    }));

                    assert[testType === 'valid' ? 'deepEqual' : 'notDeepEqual'](
                        actual,
                        expected
                    );
                });
            });
        });
    });
});
