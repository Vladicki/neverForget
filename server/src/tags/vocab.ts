// Candidate tag vocabulary for embedding-based auto-tagging. Each label is
// embedded once; an item gets a tag when its content centroid is similar enough.
// Labels are short topical concepts; kept broad so a small saved-content vault
// maps cleanly. Add domains here as the corpus grows.
export const TAG_VOCAB: string[] = [
  // tech / cs
  "distributed systems",
  "databases",
  "algorithms",
  "data structures",
  "programming languages",
  "golang",
  "web development",
  "machine learning",
  "artificial intelligence",
  "vector search",
  "system design",
  "networking",
  "security",
  "developer tools",
  "text editors",
  // work / life
  "career",
  "networking and people",
  "productivity",
  "note taking",
  "finance",
  "interview preparation",
  "meetings",
  // media / culture
  "music",
  "lyrics",
  "video",
  "design",
  "home and interior",
  "art",
  "politics",
  "news",
  "entertainment",
];
