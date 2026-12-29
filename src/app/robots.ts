import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/copa/atleta"],
    },
    sitemap: "https://aguidom.me/sitemap.xml",
  };
}
