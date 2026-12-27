import { useState } from "react";
import { api } from "../lib/api";
import { EmptyState } from "../components/ui";
import { messageOf } from "../modules/core/pages/employee-wall-parts";
import { InlineForm } from "./my-inline-form";
import { useLoaded } from "./my-profile-data";
import { whenLabel } from "./my-profile-ui";
import { Section } from "./my-section";

type Post = { id: string; title: string; body: string; author_name: string; created_at: string };
export type Posts = { can_manage: boolean; items: Post[] };
const texts = {
  post: { title: "Feeds", add: "New post", empty: "No feeds yet", hint: "Posts and announcements from HR will appear here." },
  policy: { title: "Policies", add: "Add policy", empty: "No policies yet", hint: "Company policies published by HR will appear here." },
};

export const usePosts = (kind: "post" | "policy") => useLoaded<Posts>(`/hrms/workspace/posts?kind=${kind}`, "");

export function MyPosts({ kind, posts }: { kind: "post" | "policy"; posts: ReturnType<typeof usePosts> }) {
  const text = texts[kind];
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState("");
  const [error, setError] = useState("");
  const remove = async (post: Post) => {
    if (!window.confirm(`Remove "${post.title}" for everyone?`)) return;
    setRemoving(post.id); setError("");
    try { await api(`/hrms/workspace/posts/${encodeURIComponent(post.id)}`, { method: "DELETE" }); await posts.reload(); }
    catch (problem) { setError(messageOf(problem, "Could not remove this.")); }
    finally { setRemoving(""); }
  };
  return <section className="employee-wall-card my-card">
    <div className="my-card-head"><h2>{text.title}</h2>{posts.value?.can_manage && <button type="button" className="my-button is-primary" aria-expanded={adding} onClick={() => setAdding(!adding)}>{text.add}</button>}</div>
    {adding && <InlineForm label={text.add} submit="Publish" onClose={() => setAdding(false)}
      fields={[{ name: "title", label: "Title", required: true, maxLength: 160 }, { name: "body", label: "Text", type: "textarea", required: true, maxLength: 10000 }]}
      onSubmit={async (values) => { await api("/hrms/workspace/posts", { method: "POST", body: JSON.stringify({ kind, ...values }) }); await posts.reload(); }} />}
    {error && <p className="employee-wall-error" role="alert">{error}</p>}
    <Section source={posts}>{posts.value?.items.length ? <ul className="my-list">{posts.value.items.map((post) => <li key={post.id}>
      <div><strong>{post.title}</strong><small>{post.author_name} · {whenLabel(post.created_at)}</small><p>{post.body}</p></div>
      {posts.value?.can_manage && <button type="button" className="my-button" aria-label={`Remove ${post.title}`} disabled={removing === post.id} onClick={() => void remove(post)}>Remove</button>}</li>)}</ul>
      : <EmptyState title={text.empty}>{text.hint}</EmptyState>}</Section>
  </section>;
}

export function FeedsTab() { return <MyPosts kind="post" posts={usePosts("post")} />; }
