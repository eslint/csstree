import { Ident } from '../../tokenizer/index.js';
import { parseLanguageRangeList } from './lang.js';

const ASTERISK = 0x002A;

const selectorList = {
    parse() {
        return this.createSingleNodeList(
            this.SelectorList()
        );
    }
};

const selector = {
    parse() {
        return this.createSingleNodeList(
            this.Selector()
        );
    }
};

const identList = {
    parse() {
        return this.createSingleNodeList(
            this.Identifier()
        );
    }
};

const identSequence = {
    parse() {
        const children = this.createList();

        do {
            children.push(this.Identifier());
            this.skipSC();
        } while (this.tokenType === Ident);

        return children;
    }
};

const identOrAsterisk = {
    parse() {
        return this.createSingleNodeList(
            this.isDelim(ASTERISK)
                ? this.Operator()
                : this.Identifier()
        );
    }
};

const langList = {
    parse: parseLanguageRangeList
};

const nth = {
    parse() {
        return this.createSingleNodeList(
            this.Nth()
        );
    }
};

export default {
    'dir': identList,
    'state': identList,
    'has': selectorList,
    'lang': langList,
    'matches': selectorList,
    'is': selectorList,
    '-moz-any': selectorList,
    '-webkit-any': selectorList,
    'where': selectorList,
    'not': selectorList,
    'nth-child': nth,
    'nth-last-child': nth,
    'nth-last-of-type': nth,
    'nth-of-type': nth,
    'slotted': selector,
    'host': selector,
    'host-context': selector,
    'part': identSequence,
    'highlight': identOrAsterisk
};
