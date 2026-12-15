export type CollaboratorFriend = {
  userId: string;
  name: string;
  profilePhotoUrl: string;
};

export type CollectionMember = {
  userId: string;
  name: string;
  profilePhotoUrl: string;
  role: "editor" | "viewer";
};

export type CollectionItem = {
  id: number;
  url: string;
  title: string;
  source: string;
  summary: string;
  imageUrl: string;
  note: string;
  addedByName: string;
  createdAt: string;
};

export type CollectionSummary = {
  id: string;
  name: string;
  description: string;
  emoji: string;
  isOwner: boolean;
  canEdit: boolean;
  role: "owner" | "editor" | "viewer";
  ownerName: string;
  itemCount: number;
  members: CollectionMember[];
  publicShareUrl: string | null;
  updatedAt: string;
};

export type CollectionDetail = {
  id: string;
  name: string;
  description: string;
  emoji: string;
  isOwner: boolean;
  canEdit: boolean;
  role: "owner" | "editor" | "viewer";
  ownerName: string;
  members: CollectionMember[];
  items: CollectionItem[];
  publicShareUrl: string | null;
  updatedAt: string;
};

export type CollectionsOverview = {
  collections: CollectionSummary[];
  friends: CollaboratorFriend[];
};

export type StagedCollectionStory = {
  url: string;
  title: string;
  source: string;
  summary?: string;
  imageUrl?: string;
};

export const COLLECTION_EMOJIS = ["📚", "🌏", "🚀", "📈", "💡", "☕", "🔬", "⚖️"] as const;

async function getCsrfToken(fetcher: typeof fetch): Promise<string> {
  const response = await fetcher("/api/auth/csrf", { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error("Could not verify your session.");
  const data = (await response.json()) as { token?: string };
  if (!data.token) throw new Error("Could not verify your session.");
  return data.token;
}

async function mutateJson<T>(
  method: "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const token = await getCsrfToken(fetcher);
  const response = await fetcher(path, {
    method,
    credentials: "same-origin",
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      "X-XSRF-TOKEN": token,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return undefined as T;
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error((data as { error?: string }).error || "Could not update reading list.");
  return data;
}

export async function listCollections(fetcher: typeof fetch = fetch): Promise<CollectionsOverview> {
  const response = await fetcher("/api/collections", { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error("Could not load reading lists.");
  return (await response.json()) as CollectionsOverview;
}

export async function getCollectionDetail(id: string, fetcher: typeof fetch = fetch): Promise<CollectionDetail> {
  const response = await fetcher(`/api/collections/${encodeURIComponent(id)}`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Could not load that reading list.");
  return (await response.json()) as CollectionDetail;
}

export async function createCollection(
  input: { name: string; description?: string; emoji?: string },
  fetcher: typeof fetch = fetch,
): Promise<CollectionDetail> {
  return mutateJson<CollectionDetail>("POST", "/api/collections", input, fetcher);
}

export async function updateCollection(
  id: string,
  patch: { name?: string; description?: string; emoji?: string; enablePublicShare?: boolean },
  fetcher: typeof fetch = fetch,
): Promise<CollectionDetail> {
  return mutateJson<CollectionDetail>("PATCH", `/api/collections/${encodeURIComponent(id)}`, patch, fetcher);
}

export async function deleteOrLeaveCollection(id: string, fetcher: typeof fetch = fetch): Promise<void> {
  return mutateJson<void>("DELETE", `/api/collections/${encodeURIComponent(id)}`, undefined, fetcher);
}

export async function addCollectionMember(
  collectionId: string,
  friendUserId: string,
  role: "editor" | "viewer" = "editor",
  fetcher: typeof fetch = fetch,
): Promise<CollectionDetail> {
  return mutateJson<CollectionDetail>(
    "POST",
    `/api/collections/${encodeURIComponent(collectionId)}/members`,
    { friendUserId, role },
    fetcher,
  );
}

export async function removeCollectionMember(
  collectionId: string,
  memberUserId: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  return mutateJson<void>(
    "DELETE",
    `/api/collections/${encodeURIComponent(collectionId)}/members/${encodeURIComponent(memberUserId)}`,
    undefined,
    fetcher,
  );
}

export async function addCollectionItem(
  collectionId: string,
  story: StagedCollectionStory & { note?: string },
  fetcher: typeof fetch = fetch,
): Promise<CollectionDetail> {
  return mutateJson<CollectionDetail>(
    "POST",
    `/api/collections/${encodeURIComponent(collectionId)}/items`,
    story,
    fetcher,
  );
}

export async function removeCollectionItem(
  collectionId: string,
  itemId: number,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  return mutateJson<void>(
    "DELETE",
    `/api/collections/${encodeURIComponent(collectionId)}/items/${itemId}`,
    undefined,
    fetcher,
  );
}
