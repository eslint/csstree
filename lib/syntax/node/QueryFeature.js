import {
    Ident,
    Colon
} from '../../tokenizer/index.js';

export const name = 'QueryFeature';
export const structure = {
    kind: String,
    name: String,
    value: ['Value', null]
};

export function parse(kind) {
    const start = this.tokenStart;
    const name = this.consume(Ident);
    let end = this.tokenStart;
    let value = null;

    this.skipSC();

    if (this.tokenType === Colon) {
        this.next();
        this.skipSC();

        value = this.Value();

        if (this.getFirstListNode(value.children) === null) {
            this.error('Value is expected');
        }

        end = this.tokenStart;
    }

    return {
        type: 'QueryFeature',
        loc: this.getLocation(start, end),
        kind,
        name,
        value
    };
}

export function generate(node) {
    this.token(Ident, node.name);

    if (node.value !== null) {
        this.token(Colon, ':');
        this.node(node.value);
    }
}
