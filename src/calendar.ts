import type { RemotePost } from "./postiz";

export function weekStart(date = new Date()) {
  const monday = new Date(date);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  return monday;
}

export function plusDays(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

export function formatDay(date: Date) {
  return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

export function isQueued(post: RemotePost) { return post.state.toUpperCase() === "QUEUE"; }
export function isHistory(post: RemotePost) {
  return ["PUBLISHED", "ERROR", "FAILED"].includes(post.state.toUpperCase());
}

export function postTitle(post: RemotePost) {
  const text = typeof post.content === "string" ? post.content.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : "";
  return text.slice(0, 140) || "Media post";
}

export function postStatus(post: RemotePost) {
  const state = post.state.toUpperCase();
  if (state === "PUBLISHED") return "Published";
  if (state === "FAILED" || state === "ERROR") return "Needs attention";
  if (state === "QUEUE") return "Scheduled";
  return "Draft";
}

export function visiblePosts(posts: RemotePost[], start: Date, end: Date) {
  return posts.filter(post => {
    const date = Date.parse(post.publishDate);
    return date >= +start && date < +end && (isQueued(post) || isHistory(post));
  }).sort((a, b) => Date.parse(a.publishDate) - Date.parse(b.publishDate));
}
