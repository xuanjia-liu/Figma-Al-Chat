/**
 * Decides which agent commands need the user's go-ahead before they run. The model's output can
 * be steered by text it reads (layer names, comments), so these are shown to the user first:
 *   - a command that removes a layer or a structure, or content that leaves no mark on the canvas;
 *   - a command that reaches a layer outside what the user selected;
 *   - a command that edits a style or a variable, which changes every layer that uses it.
 * A visible edit to the selected layers (a new fill, new text) runs without a card.
 *
 * The rules follow how the executor in code.ts finds what a command acts on.
 * tests/command-review.test.mjs reads code.ts and fails when an action there is not sorted here.
 */

/** Removes layers or structure, or content whose loss cannot be seen on the canvas. Always reviewed. */
export const DESTRUCTIVE_ACTIONS = new Set([
  'delete',
  'flatten',
  'flattenSingleChildGroups',
  'ungroup',
  'detachInstance',
  'removeAutoLayout',
  'removeStyle',
  'removeVariable',
  'removeVariableCollection',
  'removeMode',
  'removeUnusedComponentProperties',
  'unbindVariable',
  'clearReactions',
  'removeReaction',
  'clearAnnotations',
  'removeAnnotation',
  'clearExportSettings',
  'clearLayoutGrids',
]);

/**
 * Removals the user sees on the canvas at once, the same as any other edit to a selected layer.
 * Listed so that a new remove/clear action has to be put in one list or the other.
 */
export const VISIBLE_REMOVALS = new Set(['removeFill', 'removeStroke', 'removeGradientStop', 'clearEffects']);

/**
 * Edits to styles and variables. The executor finds these by their own id, never through the
 * selection, and the change shows on every layer that uses them.
 */
export const FILE_WIDE_ACTIONS = new Set([
  'updateStyle',
  'setStyleDescription',
  'updateGridStyle',
  'renameVariableCollection',
  'addMode',
  'renameMode',
  'renameVariable',
  'setVariableValue',
  'setVariableDescription',
  'setVariableScopes',
  'setVariableAlias',
]);

/** Commands that only look at, select or scroll to something. */
const READ_ONLY_ACTION = /^(get[A-Z]|(select|selectNodes|focusNode|focus-node|setViewport|set-viewport|zoomToSelection|zoom-to-selection)$)/;

export const isReadOnlyAction = (action) => READ_ONLY_ACTION.test(String(action));

/**
 * A real Figma id ("12:34", "I12:34;5:6") is looked up in the whole file, on any page. Any other
 * string can only match a layer the agent made or a layer inside the selection.
 */
const FIGMA_NODE_ID = /\d+:\d+/;

/** Ids as the executor reads them: it turns numbers into strings, and so does String() on a list. */
const toId = (value) => (value === undefined || value === null || value === '' ? '' : String(value));

/** Removals of a style, a variable, a collection or a mode: found by their own id, like the edits above. */
const DOCUMENT_REMOVALS = new Set(['removeStyle', 'removeVariable', 'removeVariableCollection', 'removeMode']);

/** The style, variable or collection such a command names, from the keys the executor reads. */
function getDocumentTarget(cmd) {
  if (/Style/.test(cmd.action)) return toId(cmd.styleId) || toId(cmd.id);
  if (/Collection|Mode/.test(cmd.action)) return toId(cmd.collectionId);
  return toId(cmd.variableId);
}

/**
 * The layers a command acts on: `nodeId` (or `refId` when there is none) and every entry of
 * `nodeIds`. On a command that makes a layer, `refId` only names the new layer, but duplicate and
 * createInstance read their source from it, so it is always counted.
 */
function getTargetIds(cmd) {
  const ids = [toId(cmd.nodeId) || toId(cmd.refId)];
  if (Array.isArray(cmd.nodeIds)) ids.push(...cmd.nodeIds.map(toId));
  return ids.filter(Boolean);
}

/** Other layers a command changes or attaches to: where it puts things, what it joins or copies. */
function getOtherReachedIds(cmd) {
  const ids = [cmd.parentId, cmd.parentName, cmd.startNodeId, cmd.endNodeId, cmd.baseVariantId].map(toId);
  if (Array.isArray(cmd.variants)) ids.push(...cmd.variants.map((variant) => toId(variant && variant.nodeId)));
  return ids.filter(Boolean);
}

/** Maps every node id in the selection tree / flat index to its layer name. */
export function indexKnownNodes(...sources) {
  const names = new Map();
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.id === 'string') names.set(node.id, typeof node.name === 'string' ? node.name : '');
    if (Array.isArray(node.children)) node.children.forEach(visit);
  };
  sources.forEach((list) => { if (Array.isArray(list)) list.forEach(visit); });
  return names;
}

/**
 * @returns {{ destructive: Array, outside: Array }} entries are { action, target }. `target` is the
 *   layer's own name when it is in the selection, otherwise the id the command gave. A name the
 *   command supplies is never shown: the model could use it to mislabel what it removes.
 *   `note` is 'selection' when the command names no layer and so acts on whatever is selected,
 *   and 'outside' when a removal names a layer that is not in the selection.
 */
export function findCommandsToReview(commands, knownNodes) {
  const destructive = [];
  const outside = [];
  const isOutside = (id) => FIGMA_NODE_ID.test(id) && !knownNodes.has(id);
  const label = (id) => knownNodes.get(id) || id;

  for (const cmd of Array.isArray(commands) ? commands : []) {
    if (!cmd || typeof cmd.action !== 'string' || isReadOnlyAction(cmd.action)) continue;
    const { action } = cmd;

    if (FILE_WIDE_ACTIONS.has(action)) {
      outside.push({ action, target: getDocumentTarget(cmd) });
      continue;
    }
    if (DOCUMENT_REMOVALS.has(action)) {
      destructive.push({ action, target: getDocumentTarget(cmd) });
      continue;
    }

    const targets = getTargetIds(cmd);

    if (DESTRUCTIVE_ACTIONS.has(action)) {
      // Every removal is shown, even of a layer this batch made: by then the new layer can hold
      // layers that were there before (grouped, moved or wrapped into it).
      if (targets.length === 0) destructive.push({ action, target: '', note: 'selection' });
      else {
        targets.forEach((id) => destructive.push(
          isOutside(id) ? { action, target: label(id), note: 'outside' } : { action, target: label(id) }
        ));
      }
      continue;
    }

    [...targets, ...getOtherReachedIds(cmd)]
      .filter(isOutside)
      .forEach((id) => outside.push({ action, target: label(id) }));
  }

  return { destructive, outside };
}
