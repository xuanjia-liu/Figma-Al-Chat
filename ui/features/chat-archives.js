/**
 * Keeping this window's list of saved chats in step with what is stored.
 *
 * The plugin can be open in several files at once, each window with its own list. A window sends
 * the plugin only what it changed (see `save-chat-archives` in code.ts), and the plugin answers
 * with the ids of every stored chat plus the chats this window does not hold in that version.
 */

/** id -> updatedAt for every chat in the list; sent with a save so the plugin knows what this window holds. */
export function describeKnownArchives(archives) {
  const known = {};
  for (const chat of archives || []) {
    if (chat && chat.id != null) known[String(chat.id)] = chat.updatedAt;
  }
  return known;
}

/**
 * This window's list after a save, brought in line with what is stored.
 * @param {object[]} local this window's chats; they can hold images the stored copies do not
 * @param {{ ids: string[], archives: object[] }} saved every stored id, and the stored chats
 *   this window lacks or holds in another version
 * @param {string | null} openChatId the chat that is open here: kept as it is, even when another
 *   window changed or removed it, because the conversation on screen is this window's
 * @returns {{ archives: object[], changed: boolean }}
 */
export function reconcileChatArchives(local, saved, openChatId = null) {
  const storedIds = new Set((saved.ids || []).map(String));
  const incoming = new Map((saved.archives || []).filter(chat => chat && chat.id != null).map(chat => [String(chat.id), chat]));
  const isOpen = (chat) => openChatId != null && String(chat.id) === String(openChatId);
  let changed = false;

  const archives = [];
  for (const chat of local || []) {
    const id = String(chat.id);
    if (isOpen(chat)) {
      archives.push(chat);
    } else if (!storedIds.has(id)) {
      changed = true; // removed in another window, or dropped as the least recently used
    } else if (incoming.has(id)) {
      archives.push(incoming.get(id)); // changed in another window
      changed = true;
    } else {
      archives.push(chat);
    }
    incoming.delete(id);
  }
  for (const chat of incoming.values()) {
    archives.push(chat); // saved by another window
    changed = true;
  }
  return { archives, changed };
}
