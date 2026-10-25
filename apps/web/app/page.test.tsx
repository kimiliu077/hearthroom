import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import Home from "./page";
const values = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear(),
  },
});
describe("CommonRoom entry", () => {
  it("offers a clear authentication entry point", () => {
    localStorage.clear();
    render(<Home />);
    expect(screen.getByText("CommonRoom")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create account" })).toBeTruthy();
  });
  it("can switch the authentication screen to Chinese and remembers it", () => {
    localStorage.clear();
    render(<Home />);
    fireEvent.click(screen.getByRole("button", { name: "中文" }));
    expect(screen.getByPlaceholderText("昵称")).toBeTruthy();
    expect(localStorage.getItem("cr_language")).toBe("zh");
  });
});
