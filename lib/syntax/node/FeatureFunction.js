import {
    Function as FunctionToken,
    RightParenthesis
} from '../../tokenizer/index.js';
import { generateBare as generateBareFeature } from './Feature.js';

export const name = 'FeatureFunction';
export const structure = {
    kind: String,
    feature: String,
    value: ['Declaration', 'Selector', 'Identifier', 'String', 'AtKeyword', 'Feature', 'Condition', 'Raw']
};

function getFeatureParser(kind, name) {
    const featuresOfKind = this.features[kind] || {};
    const parser = featuresOfKind[name];

    if (typeof parser !== 'function') {
        this.error(`Unknown feature ${name}()`);
    }

    return parser;
}

export function parse(kind = 'unknown') {
    const start = this.tokenStart;
    const functionName = this.consumeFunctionName();
    const valueParser = getFeatureParser.call(this, kind, functionName.toLowerCase());

    this.skipSC();

    const value = this.parseWithFallback(
        () => {
            const startValueToken = this.tokenIndex;
            const value = valueParser.call(this);

            this.skipSC();

            if (this.eof === false &&
                this.isBalanceEdge(startValueToken) === false) {
                this.error();
            }

            return value;
        },
        () => this.Raw(null, false)
    );

    if (!this.eof) {
        this.eat(RightParenthesis);
    }

    return {
        type: 'FeatureFunction',
        loc: this.getLocation(start, this.tokenStart),
        kind,
        feature: functionName,
        value
    };
}

export function generate(node) {
    this.token(FunctionToken, node.feature + '(');

    if (node.value.type === 'Feature') {
        // the function's parentheses are the feature's, so the feature is not
        // passed to this.node(): decorators and a fork's Feature generator don't
        // see it, and getTrace() returns null for it
        // (see https://github.com/eslint/csstree/issues/195)
        generateBareFeature.call(this, node.value);
    } else {
        this.node(node.value);
    }

    this.token(RightParenthesis, ')');
}
