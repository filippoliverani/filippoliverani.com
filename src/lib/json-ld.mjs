// Serialises a schema.org object for an inline `application/ld+json` block. `<` is escaped so no value can close the script tag.
export const jsonLd = (data) => JSON.stringify(data).replaceAll("<", "\\u003c");
