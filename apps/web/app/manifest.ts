import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CommonRoom",
    short_name: "CommonRoom",
    description: "A shared room for friends, family, memories, and plans.",
    start_url: "/",
    id: "/",
    scope: "/",
    display: "standalone",
    display_override: ["window-controls-overlay", "standalone"],
    prefer_related_applications: false,
    background_color: "#0b0e14",
    theme_color: "#8b7cf6",
    icons: [],
  };
}
