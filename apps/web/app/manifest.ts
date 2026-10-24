import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CommonRoom",
    short_name: "CommonRoom",
    description: "A shared room for friends, family, memories, and plans.",
    start_url: "/",
    display: "standalone",
    background_color: "#0b0e14",
    theme_color: "#8b7cf6",
    icons: [],
  };
}
