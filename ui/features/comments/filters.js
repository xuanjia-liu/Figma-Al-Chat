/**
 * Which comment threads the Comments panel shows. The list, "Select all", the counts, the summary
 * and the CSV export all take their comments from here, so none of them can act on a comment
 * that is not on screen.
 */

/** Splits the flat comment list into top-level comments and their replies, keyed by parent id. */
export function buildCommentThreads(comments) {
  const threads = new Map();
  const topLevelComments = [];

  (comments || []).forEach((comment) => {
    if (comment.parent_id) {
      if (!threads.has(comment.parent_id)) {
        threads.set(comment.parent_id, []);
      }
      threads.get(comment.parent_id).push(comment);
    } else {
      topLevelComments.push(comment);
    }
  });

  return { threads, topLevelComments };
}

/** "Needs my reply": the last word in the thread is someone else's. */
function isWaitingForReplyFrom(comment, replies, currentUserId) {
  if (replies.length === 0) return comment.user.id !== currentUserId;
  const last = [...replies].sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).pop();
  return last.user.id !== currentUserId;
}

/**
 * Applies every filter of the panel, in the order the list always has: resolved, tab (file /
 * page / selection), people, search, then "Needs my reply" or "Bookmarked".
 *
 * @param {Array} comments every comment and reply of the file
 * @param {object} filters
 * @param {boolean} filters.showResolved
 * @param {'file'|'page'|'selection'|string} filters.scope the open tab
 * @param {Map<string,string>} [filters.pageOfNode] node id -> page id, for the page tab
 * @param {string} [filters.currentPageId]
 * @param {Set<string>} [filters.selectedNodeIds] selected layers and their descendants
 * @param {((comment, threads) => boolean)|null} [filters.matchesPeople] null when no people filter is on
 * @param {((list, threads) => Array)|null} [filters.search]
 * @param {'all'|'pending'|'bookmarked'|string} [filters.filterBy]
 * @param {string} [filters.currentUserId]
 * @param {((commentId: string) => boolean)|null} [filters.isBookmarked]
 * @returns {{ visible: Array, threads: Map, topLevelComments: Array }} `visible` is unsorted.
 */
export function filterVisibleComments(comments, filters) {
  const { threads, topLevelComments } = buildCommentThreads(comments);
  const {
    showResolved, scope, pageOfNode, currentPageId, selectedNodeIds,
    matchesPeople, search, filterBy, currentUserId, isBookmarked
  } = filters;

  let visible = showResolved ? topLevelComments : topLevelComments.filter((c) => !c.resolved_at);

  if (scope === 'page') {
    visible = visible.filter((c) => {
      const nodeId = c.client_meta?.node_id;
      if (!nodeId) return false;
      const pageId = pageOfNode?.get(nodeId);
      return !pageId || pageId === currentPageId;
    });
  } else if (scope === 'selection') {
    visible = visible.filter((c) => {
      const nodeId = c.client_meta?.node_id;
      return !!nodeId && !!selectedNodeIds && selectedNodeIds.has(nodeId);
    });
  }

  if (matchesPeople) visible = visible.filter((c) => matchesPeople(c, threads));
  if (search) visible = search(visible, threads);

  if (filterBy === 'pending') {
    visible = visible.filter((c) => isWaitingForReplyFrom(c, threads.get(c.id) || [], currentUserId));
  } else if (filterBy === 'bookmarked') {
    visible = typeof isBookmarked === 'function' ? visible.filter((c) => isBookmarked(c.id)) : [];
  }

  return { visible, threads, topLevelComments };
}
