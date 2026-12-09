import * as scope from '../scope/index.js';
import atrule from '../atrule/index.js';
import pseudo from '../pseudo/index.js';
import * as node from '../node/index-parse.js';
import {
    Ident,
    String as StringToken,
    Function as FunctionToken,
    LeftParenthesis,
    Colon,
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
            anchored() {
                if (this.tokenType === LeftParenthesis ||
                    this.tokenType === FunctionToken ||
                    (this.tokenType === Ident &&
                        this.cmpStr(this.tokenStart, this.tokenEnd, 'not') &&
                        (this.lookupTypeNonSC(1) === LeftParenthesis ||
                            this.lookupTypeNonSC(1) === FunctionToken))) {
                    return this.Condition('anchored');
                }

                return this.QueryFeature('anchored');
            }
        }
    },
    scope,
    atrule,
    pseudo,
    node,
    tokenize
};
