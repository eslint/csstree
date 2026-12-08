import * as scope from '../scope/index.js';
import atrule from '../atrule/index.js';
import pseudo from '../pseudo/index.js';
import * as node from '../node/index-parse.js';
import {
    Ident,
    String as StringToken,
    Colon,
    LeftParenthesis,
    Function as FunctionToken,
    tokenize
} from '../../tokenizer/index.js';

function identifier() {
    return this.Identifier();
}

function fontFormat() {
    switch (this.tokenType) {
        case Ident:
            return this.Identifier();

        case StringToken:
            return this.String();

        default:
            this.error('Identifier or string is expected');
    }
}

export default {
    parseContext: {
        default: 'StyleSheet',
        stylesheet: 'StyleSheet',
        atrule: 'Atrule',
        atrulePrelude(options) {
            return this.AtrulePrelude(options.atrule ? String(options.atrule) : null);
        },
        mediaQueryList: 'MediaQueryList',
        mediaQuery: 'MediaQuery',
        condition(options) {
            return this.Condition(options.kind);
        },
        rule: 'Rule',
        selectorList: 'SelectorList',
        selector: 'Selector',
        block() {
            return this.Block(true);
        },
        declarationList: 'DeclarationList',
        declaration: 'Declaration',
        value: 'Value'
    },
    features: {
        supports: {
            selector() {
                return this.Selector();
            },
            'font-tech': identifier,
            'font-format': fontFormat,
            'at-rule'() {
                return this.AtKeyword();
            },
            'named-feature': identifier,
            env: identifier
        },
        container: {
            style() {
                if (this.tokenType === Ident && this.lookupTypeNonSC(1) !== Colon) {
                    return this.Identifier();
                }

                return this.Declaration();
            },
            'scroll-state'() {
                const nextType = this.lookupTypeNonSC(1);

                // scroll-state(stuck: top)
                if (this.tokenType === Ident && nextType !== LeftParenthesis && nextType !== FunctionToken) {
                    return this.Feature('scroll-state', true);
                }

                // scroll-state((stuck: top) and (snapped: x)), scroll-state(not (stuck: top))
                return this.Condition('scroll-state');
            }
        }
    },
    scope,
    atrule,
    pseudo,
    node,
    tokenize
};
