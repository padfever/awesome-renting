import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";

const schemaPath = new URL("../index/source-index.schema.json", import.meta.url);
const indexPath = new URL("../index/source-index.json", import.meta.url);
const schema = JSON.parse(readFileSync(schemaPath, "utf8"));
const ajv = new Ajv2020({ allErrors: true, strict: true });
const schemaValidate = ajv.compile(schema);

function fail(message) {
  throw new Error(message);
}

function canonicalUrl(value, path) {
  const url = new URL(value);
  if (url.protocol !== "https:") fail(`${path}: only HTTPS URLs are allowed`);
  if (url.username || url.password || url.port) fail(`${path}: URL credentials and ports are not allowed`);
  url.hash = "";
  return url.toString();
}

function uniqueIds(value, key, ids) {
  for (const [position, record] of value.entries()) {
    if (ids.has(record.id)) fail(`/${key}/${position}/id: duplicate ID ${record.id}`);
    ids.add(record.id);
  }
}

export function validateRegistry(value) {
  if (!schemaValidate(value)) {
    const details = schemaValidate.errors.map((error) => `${error.instancePath || "/"}: ${error.message}`).join("\n");
    fail(`Registry schema validation failed:\n${details}`);
  }

  const ids = new Set();
  uniqueIds(value.jurisdictions, "jurisdictions", ids);
  uniqueIds(value.publishers, "publishers", ids);
  uniqueIds(value.collections, "collections", ids);
  uniqueIds(value.documents, "documents", ids);
  uniqueIds(value["help-resources"], "help-resources", ids);

  const jurisdictions = new Map(value.jurisdictions.map((item) => [item.id, item]));
  const publishers = new Map(value.publishers.map((item) => [item.id, item]));
  const collections = new Map(value.collections.map((item) => [item.id, item]));
  const urls = new Map();
  const citations = new Set();

  for (const jurisdiction of value.jurisdictions) {
    const parent = jurisdiction["parent-id"] ? jurisdictions.get(jurisdiction["parent-id"]) : null;
    if (jurisdiction.type === "federal") {
      if (jurisdiction["parent-id"] !== null || jurisdiction.state !== null) fail(`Jurisdiction ${jurisdiction.id}: federal root requires null parent and state`);
    } else if (["state", "territory", "district"].includes(jurisdiction.type)) {
      if (parent?.type !== "federal" || !jurisdiction.state) fail(`Jurisdiction ${jurisdiction.id}: ${jurisdiction.type} requires a federal parent and state code`);
    } else if (!["state", "territory", "district"].includes(parent?.type ?? "") || parent.state !== jurisdiction.state) {
      fail(`Jurisdiction ${jurisdiction.id}: city requires a matching state, territory, or district parent`);
    }
  }

  for (const collection of value.collections) {
    const publisher = publishers.get(collection["publisher-id"]);
    if (!publisher) fail(`Collection ${collection.id}: unknown publisher ${collection["publisher-id"]}`);
    for (const host of collection["allowed-hosts"]) {
      if (!publisher["allowed-hosts"].includes(host)) fail(`Collection ${collection.id}: host ${host} is not allowed by its publisher`);
    }
    const host = new URL(collection["start-url"]).hostname;
    if (!collection["allowed-hosts"].includes(host)) fail(`Collection ${collection.id}: start URL host ${host} is not allowed`);
  }

  for (const document of value.documents) {
    const jurisdiction = jurisdictions.get(document["jurisdiction-id"]);
    const publisher = publishers.get(document["publisher-id"]);
    const collection = collections.get(document["collection-id"]);
    if (!jurisdiction) fail(`Document ${document.id}: unknown jurisdiction`);
    if (!publisher) fail(`Document ${document.id}: unknown publisher`);
    if (!collection) fail(`Document ${document.id}: unknown collection`);
    if (collection["publisher-id"] !== publisher.id) fail(`Document ${document.id}: collection and publisher do not match`);
    const url = canonicalUrl(document["canonical-url"], `Document ${document.id}`);
    if (!collection["allowed-hosts"].includes(new URL(url).hostname)) fail(`Document ${document.id}: canonical URL host is not allowed`);
    if (urls.has(url)) fail(`Document ${document.id}: duplicate canonical URL with ${urls.get(url)}`);
    urls.set(url, document.id);
    const citation = document.citation;
    const citationKey = JSON.stringify([
      document["jurisdiction-id"],
      citation.code.trim().toLowerCase(),
      citation.chapter?.trim().toLowerCase() ?? null,
      citation.section.trim().toLowerCase(),
    ]);
    if (citations.has(citationKey)) fail(`Document ${document.id}: duplicate legal citation`);
    citations.add(citationKey);
    const { "effective-from": start, "effective-to": end } = document.validity;
    if (start && end && start > end) fail(`Document ${document.id}: effective-from follows effective-to`);
  }

  for (const resource of value["help-resources"]) {
    if (!jurisdictions.has(resource["jurisdiction-id"])) fail(`Help resource ${resource.id}: unknown jurisdiction`);
    canonicalUrl(resource.url, `Help resource ${resource.id}`);
  }

  return value;
}

function checkInvalidExamples(valid) {
  const examples = [
    (value) => { value.documents[0]["canonicalUrl"] = value.documents[0]["canonical-url"]; },
    (value) => { value.documents[1].id = value.documents[0].id; },
    (value) => { value.documents[0]["jurisdiction-id"] = "missing"; },
    (value) => { value.documents[0]["canonical-url"] = "https://example.com/statute"; },
    (value) => { value["schema-version"] = 2; },
    (value) => { value.unexpected = true; },
  ];
  for (const mutate of examples) {
    const value = structuredClone(valid);
    mutate(value);
    assert.throws(() => validateRegistry(value));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const index = validateRegistry(JSON.parse(readFileSync(indexPath, "utf8")));
  checkInvalidExamples(index);
  console.log(`Validated ${index.documents.length} documents, ${index.publishers.length} publishers, and ${index.collections.length} collections.`);
}
