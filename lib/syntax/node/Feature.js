import {
    WhiteSpace,
    Comment,
    Ident,
    Number,
    Dimension,
    Function as FunctionToken,
    LeftParenthesis,
    RightParenthesis,
    Colon,
    Delim
} from '../../tokenizer/index.js';

const SOLIDUS = 0x002F;  // U+002F SOLIDUS (/)

// Kinds whose feature values are a sequence of component values rather than
// a single media feature value, e.g. `anchored(fallback: --foo flip-block)`
const sequenceValueKinds = new Set(['anchored']);

export const name = 'Feature';
export const structure = {
    kind: String,
    name: String,
    value: ['Identifier', 'Number', 'Dimension', 'Ratio', 'Function', 'Value', null]
};

function endsInUnclosedBlock(startToken) {
    if (!this.eof) {
        return false;
    }

    for (let index = startToken; index < this.tokenIndex; index++) {
        if (this.isBlockOpenerTokenType(this.getTokenType(index)) &&
            this.getBlockTokenPairIndex(index) === -1) {
            return true;
        }
    }

    return false;
}

function consumeSequenceValue() {
    const start = this.tokenStart;
    const startValueToken = this.tokenIndex;
    const value = this.Value();
    let end = this.tokenStart;

    if (this.getFirstListNode(value.children) === null) {
        this.error('Value is expected');
    }

    // the value ends at its last component value, not at trailing whitespace or
    // comments; a block left open at the end of input runs to the end of input,
    // so the whitespace and comments at the end belong to it and stay
    if (!endsInUnclosedBlock.call(this, startValueToken)) {
        let lastValueToken = this.tokenIndex - 1;

        while (lastValueToken > startValueToken) {
            const type = this.getTokenType(lastValueToken);

            if (type !== WhiteSpace && type !== Comment) {
                break;
            }

            lastValueToken--;
        }

        end = this.getTokenEnd(lastValueToken);
    }

    // trim the value's location the same way as the feature's
    value.loc = this.getLocation(start, end);

    return { value, end };
}

// A feature has parentheses of its own, e.g. `(stuck: top)`, unless a function
// provides them, e.g. `scroll-state(stuck: top)`. The latter is a bare feature.
export function parse(kind, bare = false) {
    const start = this.tokenStart;
    let name;
    let value = null;
    let end;

    if (!bare) {
        this.eat(LeftParenthesis);
        this.skipSC();
    }

    name = this.consume(Ident);
    end = this.tokenStart;
    this.skipSC();

    if (this.tokenType !== RightParenthesis && sequenceValueKinds.has(kind)) {
        this.eat(Colon);
        this.skipSC();

        ({ value, end } = consumeSequenceValue.call(this));
    } else if (this.tokenType !== RightParenthesis) {
        this.eat(Colon);
        this.skipSC();

        switch (this.tokenType) {
            case Number:
                if (this.lookupNonWSType(1) === Delim) {
                    value = this.Ratio();
                } else {
                    value = this.Number();
                }

                break;

            case Dimension:
                value = this.Dimension();
                break;

            case Ident:
                value = this.Identifier();
                break;

            case FunctionToken:
                value = this.parseWithFallback(
                    () => {
                        const res = this.Function(this.readSequence, this.scope.Value);

                        if (this.isDelim(SOLIDUS, this.lookupOffsetNonSC(0))) {
                            this.error();
                        }

                        return res;
                    },
                    () => {
                        return this.Ratio();
                    }
                );
                break;

            default:
                this.error('Number, dimension, ratio or identifier is expected');
        }

        end = this.tokenStart;
        this.skipSC();
    }

    if (!bare) {
        if (!this.eof) {
            this.eat(RightParenthesis);
        }

        end = this.tokenStart;
    }

    return {
        type: 'Feature',
        loc: this.getLocation(start, end),
        kind,
        name,
        value
    };
}

export function generate(node, options) {
    // a bare feature's parentheses are supplied by the enclosing FeatureFunction
    const bare = Boolean(options && options.bare);

    if (!bare) {
        this.token(LeftParenthesis, '(');
    }

    this.token(Ident, node.name);

    if (node.value !== null) {
        this.token(Colon, ':');
        this.node(node.value);
    }

    if (!bare) {
        this.token(RightParenthesis, ')');
    }
}
