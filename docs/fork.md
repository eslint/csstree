# Fork
`fork` allows advanced users to extend or in general change how CSS is parsed.
As such this is an advanced API and requires knowledge how the parser works.

## List Methods
Csstree allows using lists or arrays based on the [list](./parsing.md#list) parse option.
As such the following APIs should be used to create and query a list:
- `createList()`
- `createSingleNodeList(node)`
- `getFirstListNode(list)`
- `getLastListNode(list)`
- `isListEmpty(list)`

You can use shared APIs of the [List](./list.md#api-reference) and [Array](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array), such as `push`, `forEach` or `some`.
The following example shows how to create a list and parse the elements delimited by commas:
```js
const children = this.createList(); // Create an empty list

this.skipSC(); // Skip any whitespace and comments

while (!this.eof) { // While not at the end of the file
    children.push(this.ListItem()); // Add the list item

    if (this.tokenType !== Comma) { // Check if at the end or there are more list members
        break;
    }

     this.next(); // Go to the next list item
}
```
