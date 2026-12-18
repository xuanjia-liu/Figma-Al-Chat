/**
 * Decides which agent commands need the user's go-ahead before they run. The model's output can
 * be steered by text it reads (layer names, comments), so anything that removes content or
 * reaches past what the user selected is shown to them first.
 */

const DESTRUCTIVE_ACTIONS = new Set([
  'delete',
  'removeStyle',
  'removeVariable',
  'removeVariableCollection',
  'removeMode',
  'removeUnusedComponentProperties',
  'detachInstance',
  'flatten',
]);

/** Commands that only look at, select or scroll to something. */
const READ_ONLY_ACTION = /^(get[A-Z]|select$|selectNodes$|focusNode$|setViewport$|zoomToSelection$)/;

const FIGMA_NODE_ID = /^I?\d+:\d+/;
const TARGET_KEYS = ['nodeId', 'targetId', 'targetNodeId', 'sourceId'];

function getTargetIds(cmd) {
  const ids = TARGET_KEYS.map((key) => cmd[key]);
  if (Array.isArray(cmd.nodeIds)) ids.push(...cmd.nodeIds);
  return ids.filter((id) => typeof id === 'string' && id);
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
 * @returns {{ destructive: Array, outside: Array }} entries are { action, target }, where target
 *   is a layer name when known, otherwise the id or name given in the command.
 */
export function findCommandsToReview(commands, knownNodes) {
  const createdInBatch = new Set(
    commands.map((cmd) => cmd && cmd.refId).filter((id) => typeof id === 'string' && id)
  );
  const destructive = [];
  const outside = [];

  for (const cmd of commands) {
    if (!cmd || typeof cmd.action !== 'string' || READ_ONLY_ACTION.test(cmd.action)) continue;

    const targets = getTargetIds(cmd);
    const describe = (id) => knownNodes.get(id) || cmd.name || cmd.styleId || cmd.variableId || cmd.collectionId || id || '';

    if (DESTRUCTIVE_ACTIONS.has(cmd.action)) {
      // Cleaning up something this same batch created is not a loss.
      const onlyNewNodes = targets.length > 0
        && targets.every((id) => !FIGMA_NODE_ID.test(id) && createdInBatch.has(id));
      if (!onlyNewNodes) {
        const listed = targets.length > 0 ? targets : [''];
        listed.forEach((id) => destructive.push({ action: cmd.action, target: String(describe(id)) }));
      }
      continue;
    }

    targets
      .filter((id) => FIGMA_NODE_ID.test(id) && !knownNodes.has(id))
      .forEach((id) => outside.push({ action: cmd.action, target: String(describe(id)) }));
  }

  return { destructive, outside };
}
