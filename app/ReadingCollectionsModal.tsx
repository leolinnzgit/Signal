"use client";

import React, { FormEvent, useEffect, useState } from "react";
import {
  addCollectionItem,
  addCollectionMember,
  COLLECTION_EMOJIS,
  createCollection,
  deleteOrLeaveCollection,
  getCollectionDetail,
  listCollections,
  removeCollectionItem,
  removeCollectionMember,
  updateCollection,
  type CollaboratorFriend,
  type CollectionDetail,
  type CollectionItem,
  type CollectionSummary,
  type StagedCollectionStory,
} from "./reading-collections";
import "./reading-collections.css";

export default function ReadingCollectionsModal({
  isOpen,
  onClose,
  pendingStory,
  onOpenArticle,
  onPlayCollection,
}: {
  isOpen: boolean;
  onClose: () => void;
  pendingStory?: StagedCollectionStory | null;
  onOpenArticle?: (article: { url: string; title: string; source: string; summary?: string }) => void;
  onPlayCollection?: (items: CollectionItem[], collectionName: string) => void;
}) {
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [friends, setFriends] = useState<CollaboratorFriend[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CollectionDetail | null>(null);
  const [newName, setNewName] = useState("");
  const [newEmoji, setNewEmoji] = useState<string>("📚");
  const [storyNote, setStoryNote] = useState("");
  const [inviteFriendId, setInviteFriendId] = useState("");
  const [inviteRole, setInviteRole] = useState<"editor" | "viewer">("editor");
  const [copiedDigest, setCopiedDigest] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function refreshOverview(preferredId?: string | null) {
    setLoading(true);
    setError("");
    try {
      const res = await listCollections();
      setCollections(res.collections);
      setFriends(res.friends);
      const nextId =
        preferredId && res.collections.some((c) => c.id === preferredId)
          ? preferredId
          : res.collections[0]?.id ?? null;
      setSelectedId(nextId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load reading lists.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!isOpen) return;
    setNotice("");
    setStoryNote("");
    setCopiedDigest(false);
    void refreshOverview(selectedId);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    getCollectionDetail(selectedId)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load list.");
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (newName.trim().length < 2 || busy) return;
    setBusy(true);
    setError("");
    try {
      const created = await createCollection({ name: newName.trim(), emoji: newEmoji });
      setNewName("");
      if (pendingStory) {
        const withStory = await addCollectionItem(created.id, { ...pendingStory, note: storyNote.trim() });
        setDetail(withStory);
        setNotice(`Created "${created.name}" and added story.`);
      } else {
        setDetail(created);
      }
      await refreshOverview(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create reading list.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddPendingTo(collectionId: string) {
    if (!pendingStory || busy) return;
    setBusy(true);
    setError("");
    try {
      const updated = await addCollectionItem(collectionId, { ...pendingStory, note: storyNote.trim() });
      setDetail(updated);
      setSelectedId(collectionId);
      setNotice(`Saved to "${updated.name}".`);
      await refreshOverview(collectionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save story to list.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveItem(itemId: number) {
    if (!detail || busy) return;
    setBusy(true);
    setError("");
    try {
      await removeCollectionItem(detail.id, itemId);
      setDetail({ ...detail, items: detail.items.filter((i) => i.id !== itemId) });
      await refreshOverview(detail.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove story.");
    } finally {
      setBusy(false);
    }
  }

  async function handleInviteFriend(e: FormEvent) {
    e.preventDefault();
    if (!detail || !inviteFriendId || busy) return;
    setBusy(true);
    setError("");
    try {
      const updated = await addCollectionMember(detail.id, inviteFriendId, inviteRole);
      setDetail(updated);
      setInviteFriendId("");
      setNotice("Friend invited to collaborate.");
      await refreshOverview(detail.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not invite friend.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleShare() {
    if (!detail || busy) return;
    setBusy(true);
    setError("");
    setCopiedDigest(false);
    try {
      const updated = await updateCollection(detail.id, {
        enablePublicShare: !detail.publicShareUrl,
      });
      setDetail(updated);
      await refreshOverview(detail.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update digest link.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteList() {
    if (!detail || busy) return;
    setBusy(true);
    setError("");
    try {
      await deleteOrLeaveCollection(detail.id);
      setDetail(null);
      await refreshOverview(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete reading list.");
    } finally {
      setBusy(false);
    }
  }

  const availableFriends = friends.filter(
    (f) => !detail?.members.some((m) => m.userId === f.userId),
  );

  return (
    <div
      className="collections-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="collections-modal" role="dialog" aria-modal="true" aria-labelledby="collections-modal-title">
        <header className="mute-rules-header">
          <div>
            <p>Collaborative curation</p>
            <h2 id="collections-modal-title">
              {pendingStory ? "Save story to a reading list" : "Reading lists & friend collections"}
            </h2>
          </div>
          <button type="button" className="mute-rules-close" aria-label="Close reading lists" onClick={onClose}>
            ×
          </button>
        </header>

        {pendingStory && (
          <div className="collections-pending-story">
            <small>{pendingStory.source}</small>
            <strong style={{ display: "block" }}>{pendingStory.title}</strong>
            <input
              type="text"
              value={storyNote}
              onChange={(e) => setStoryNote(e.target.value)}
              placeholder="Optional curator note for your list or friends…"
              maxLength={600}
            />
          </div>
        )}

        {error && <p className="social-error" role="alert">{error}</p>}
        {notice && <p className="social-notice" role="status">{notice}</p>}

        <div className="collections-layout">
          <aside className="collections-sidebar" aria-label="Your reading lists">
            {loading && collections.length === 0 ? (
              <p className="social-empty">Loading lists…</p>
            ) : collections.length === 0 ? (
              <p className="social-empty">Create your first reading list below.</p>
            ) : (
              collections.map((col) => (
                <div key={col.id} style={{ display: "flex", gap: "0.3rem", alignItems: "center" }}>
                  <button
                    type="button"
                    className={`collection-nav-item${selectedId === col.id ? " active" : ""}`}
                    style={{ flex: 1 }}
                    onClick={() => setSelectedId(col.id)}
                  >
                    <span>
                      {col.emoji} {col.name}
                    </span>
                    <small>{col.itemCount}</small>
                  </button>
                  {pendingStory && col.canEdit && (
                    <button
                      type="button"
                      className="mute-rules-chip active"
                      disabled={busy}
                      onClick={() => void handleAddPendingTo(col.id)}
                      title={`Save to ${col.name}`}
                    >
                      + Save
                    </button>
                  )}
                </div>
              ))
            )}

            <form className="collections-create-form" onSubmit={handleCreate}>
              <select
                value={newEmoji}
                onChange={(e) => setNewEmoji(e.target.value)}
                aria-label="List icon"
                style={{ borderRadius: "8px", padding: "0.35rem" }}
              >
                {COLLECTION_EMOJIS.map((em) => (
                  <option key={em} value={em}>
                    {em}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="New list name…"
                maxLength={100}
                aria-label="New reading list name"
              />
              <button type="submit" className="mute-rules-chip active" disabled={busy || newName.trim().length < 2}>
                {pendingStory ? "+ Create & save" : "+ Create"}
              </button>
            </form>
          </aside>

          <div>
            {!detail ? (
              <p className="social-empty">Select or create a reading list to view stories and invite Signal friends.</p>
            ) : (
              <>
                <div className="collection-detail-header">
                  <div>
                    <h3>
                      {detail.emoji} {detail.name}
                    </h3>
                    <small style={{ opacity: 0.75 }}>
                      {detail.isOwner ? "Owned by you" : `Shared by ${detail.ownerName} (${detail.role})`} ·{" "}
                      {detail.items.length} {detail.items.length === 1 ? "story" : "stories"}
                    </small>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
                    {pendingStory && detail.canEdit && (
                      <button
                        type="button"
                        className="mute-rules-chip active"
                        disabled={busy}
                        onClick={() => void handleAddPendingTo(detail.id)}
                      >
                        + Save story here
                      </button>
                    )}
                    {onPlayCollection && detail.items.length > 0 && (
                      <button
                        type="button"
                        className="mute-rules-chip"
                        onClick={() => {
                          onClose();
                          onPlayCollection(detail.items, detail.name);
                        }}
                      >
                        ▶ Play list
                      </button>
                    )}
                    {detail.isOwner && (
                      <button type="button" className="mute-rules-chip" disabled={busy} onClick={() => void handleToggleShare()}>
                        {detail.publicShareUrl ? "Disable digest link" : "Share digest link"}
                      </button>
                    )}
                    <button type="button" className="mute-rule-remove" disabled={busy} onClick={() => void handleDeleteList()}>
                      {detail.isOwner ? "Delete list" : "Leave list"}
                    </button>
                  </div>
                </div>

                {detail.publicShareUrl && (
                  <div className="podcast-feed-url-box" style={{ marginBottom: "0.8rem" }}>
                    <input
                      type="text"
                      readOnly
                      value={detail.publicShareUrl}
                      aria-label="Hosted digest link"
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <button
                      type="button"
                      className="mute-rules-chip active"
                      onClick={() => {
                        void navigator.clipboard.writeText(detail.publicShareUrl!).then(() => setCopiedDigest(true));
                      }}
                    >
                      {copiedDigest ? "Copied" : "Copy link"}
                    </button>
                  </div>
                )}

                <div className="collection-collaborators-box">
                  <strong>Collaborators ({detail.members.length})</strong>
                  {detail.members.length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.4rem" }}>
                      {detail.members.map((m) => (
                        <span key={m.userId} className="insights-stale-chip">
                          {m.name} <small>({m.role})</small>
                          {detail.isOwner && (
                            <button
                              type="button"
                              className="mute-rule-remove"
                              onClick={() =>
                                void removeCollectionMember(detail.id, m.userId).then(() =>
                                  getCollectionDetail(detail.id).then(setDetail),
                                )
                              }
                            >
                              ×
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                  {detail.isOwner && availableFriends.length > 0 && (
                    <form
                      onSubmit={handleInviteFriend}
                      style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.5rem" }}
                    >
                      <select
                        value={inviteFriendId}
                        onChange={(e) => setInviteFriendId(e.target.value)}
                        aria-label="Choose a Signal friend to invite"
                        style={{ borderRadius: "8px", padding: "0.35rem 0.5rem" }}
                      >
                        <option value="">Invite a friend…</option>
                        {availableFriends.map((f) => (
                          <option key={f.userId} value={f.userId}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={inviteRole}
                        onChange={(e) => setInviteRole(e.target.value as "editor" | "viewer")}
                        aria-label="Collaborator permission"
                        style={{ borderRadius: "8px", padding: "0.35rem 0.5rem" }}
                      >
                        <option value="editor">Can add stories</option>
                        <option value="viewer">View only</option>
                      </select>
                      <button type="submit" className="mute-rules-chip" disabled={!inviteFriendId || busy}>
                        Invite
                      </button>
                    </form>
                  )}
                </div>

                {detail.items.length === 0 ? (
                  <p className="social-empty">No stories in this list yet. Tap “Save to list” on any story card or reader toolbar.</p>
                ) : (
                  <ul className="collection-items-list">
                    {detail.items.map((item) => (
                      <li key={item.id} className="collection-item-card">
                        <small style={{ opacity: 0.72 }}>
                          {item.source || "Story"} · Added by {item.addedByName}
                        </small>
                        <h4>{item.title}</h4>
                        {item.note && <p className="collection-item-note">📝 {item.note}</p>}
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", marginTop: "0.45rem" }}>
                          {onOpenArticle && (
                            <button
                              type="button"
                              className="mute-rules-chip"
                              onClick={() => {
                                onClose();
                                onOpenArticle({
                                  url: item.url,
                                  title: item.title,
                                  source: item.source || detail.name,
                                  summary: item.summary,
                                });
                              }}
                            >
                              Read in Signal
                            </button>
                          )}
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="podcast-feed-link-pill"
                          >
                            Original ↗
                          </a>
                          {detail.canEdit && (
                            <button
                              type="button"
                              className="mute-rule-remove"
                              disabled={busy}
                              onClick={() => void handleRemoveItem(item.id)}
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
