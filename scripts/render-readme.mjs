import { readFileSync, writeFileSync } from "node:fs";

const index = JSON.parse(readFileSync(new URL("../index/source-index.json", import.meta.url), "utf8"));
const readmePath = new URL("../README.md", import.meta.url);
const readme = readFileSync(readmePath, "utf8");
const heading = "## Primary legal sources";
const start = readme.indexOf(heading);
const end = readme.indexOf("\n## US Tenant Handbooks and Guides", start);
if (start < 0 || end < 0) throw new Error("README source-section markers are missing");

const jurisdictions = new Map(index.jurisdictions.map((item) => [item.id, item]));
const collections = new Map(index.collections.map((item) => [item.id, item]));
const lines = [
  heading,
  "",
  "Official statutes and ordinances. These are distinct from the explanatory handbooks and guides below.",
  "This section is generated from `index/source-index.json`; edit the JSON registry instead.",
];

for (const jurisdiction of index.jurisdictions) {
  const documents = index.documents.filter((document) => document["jurisdiction-id"] === jurisdiction.id);
  if (!documents.length) continue;
  lines.push("", `### ${jurisdiction.name}`);
  const collectionIds = [...new Set(documents.map((document) => document["collection-id"]))].sort((left, right) => {
    const leftTitle = collections.get(left).title;
    const rightTitle = collections.get(right).title;
    return leftTitle.localeCompare(rightTitle);
  });
  for (const collectionId of collectionIds) {
    const collection = collections.get(collectionId);
    lines.push("", `#### ${collection.title}`, "");
    const collectionDocuments = documents
      .filter((document) => document["collection-id"] === collectionId)
      .sort((left, right) => left.id.localeCompare(right.id));
    for (const document of collectionDocuments) {
      const citation = document.citation;
      lines.push(`- [${document.title}](${document["canonical-url"]}) — ${citation.code} § ${citation.section}`);
    }
  }
}

const output = `${readme.slice(0, start)}${lines.join("\n")}\n${readme.slice(end)}`;
if (process.argv.includes("--check")) {
  if (output !== readme) throw new Error("README primary legal sources are stale; run npm run build");
} else {
  writeFileSync(readmePath, output);
  console.log(`Rendered ${index.documents.length} documents across ${jurisdictions.size} jurisdictions.`);
}
