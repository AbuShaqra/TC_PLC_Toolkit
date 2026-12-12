/**
 * @file completion/libraryKinds.js
 * @description How a library's types are shown in a completion list, shared by the two places that offer them:
 * after the namespace (memberAccess.js) and without it (sources.js). Its own file because those two modules
 * already depend on each other through features/core.js.
 */

'use strict';

/** LSP CompletionItemKind per `.tmc` type kind (Class / Struct / Enum / Interface). */
const LIB_KIND_ITEM = {
    fb: { kind: 7, label: 'Function Block' },
    struct: { kind: 22, label: 'Struct' },
    enum: { kind: 13, label: 'Enum' },
    interface: { kind: 8, label: 'Interface' },
    function: { kind: 3, label: 'Function' }
};

/** Names a library keeps for itself by its own convention (`mc_internal_…`, `FW_…`, `_…`): ranked last. */
const LIB_INTERNAL_NAME = /^(?:_|FW_)|internal/i;

module.exports = { LIB_KIND_ITEM, LIB_INTERNAL_NAME };
