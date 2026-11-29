export default function (eleventyConfig) {
  // Passthrough
  eleventyConfig.addPassthroughCopy("src/css");
  eleventyConfig.addPassthroughCopy("src/admin");
  eleventyConfig.addPassthroughCopy("src/images");
  eleventyConfig.addPassthroughCopy("src/js");
  // Cloudflare reads _headers from the output root
  eleventyConfig.addPassthroughCopy({ "src/_headers": "_headers" });

  // Links that leave the corpus open in a new window; links within it stay put.
  eleventyConfig.addTransform("outbound-links", function (content) {
    if (!(this.page.outputPath || "").endsWith(".html")) return content;
    return content.replace(/<a\b([^>]*?)>/gi, (tag, attrs) => {
      const href = (attrs.match(/\shref\s*=\s*"([^"]*)"/i) || [])[1] || "";
      if (!/^https?:\/\//i.test(href) || /\starget\s*=/i.test(attrs)) return tag;
      let host = "";
      try { host = new URL(href).hostname; } catch (e) { return tag; }
      if (host === "corpus.rmm.bladeoftheempire.com") return tag;
      const rel = /\srel\s*=/i.test(attrs) ? "" : ' rel="noopener noreferrer"';
      return `<a${attrs} target="_blank"${rel}>`;
    });
  });

  // Simple date filters
  eleventyConfig.addFilter("readableDate", (dateObj) => {
    if (!dateObj) return "";
    return new Date(dateObj).toLocaleDateString("en-GB", {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "Europe/Stockholm"
    });
  });

  eleventyConfig.addFilter("isoDate", (dateObj) => {
    if (!dateObj) return "";
    return new Date(dateObj).toISOString();
  });

  // Collections
  eleventyConfig.addCollection("items", (collectionApi) => {
    return collectionApi
      .getFilteredByGlob("src/content/items/**/*.md")
      .sort((a, b) => {
        const dateA = a.data.captured_at || a.data.date_published || a.date;
        const dateB = b.data.captured_at || b.data.date_published || b.date;
        return new Date(dateB) - new Date(dateA);
      });
  });

  eleventyConfig.addCollection("episodes", (collectionApi) =>
    collectionApi.getFilteredByGlob("src/content/scripts/**/*.md")
  );

  eleventyConfig.addCollection("shows", (collectionApi) => {
    const episodes = collectionApi.getFilteredByGlob("src/content/scripts/**/*.md");
    const shows = {};

    for (const ep of episodes) {
      const showName = ep.data.show || "Unknown";
      const slug = ep.filePathStem.split("/")[3] || showName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      if (!shows[slug]) {
        shows[slug] = { name: showName, slug, episodes: [] };
      }
      shows[slug].episodes.push(ep);
    }

    return Object.values(shows).map(show => {
      show.episodes.sort((a, b) => {
        const sa = a.data.season || 0;
        const sb = b.data.season || 0;
        if (sa !== sb) return sa - sb;
        return (a.data.episode || 0) - (b.data.episode || 0);
      });
      return show;
    });
  });

  return {
    dir: {
      input: "src",
      output: "_site",
      includes: "_includes",
      data: "_data"
    },
    templateFormats: ["njk", "md", "html", "liquid"],
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk"
  };
}