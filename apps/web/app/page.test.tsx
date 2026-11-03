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
    // Default is Sign in; registration stays one tap away.
    localStorage.clear();
    render(<Home />);
    expect(screen.getByText("CommonRoom")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.getByPlaceholderText("Email").getAttribute("autocomplete")).toBe("email");
    expect(screen.getByPlaceholderText("Password (10+ characters)").getAttribute("autocomplete")).toBe("current-password");
    expect(screen.queryByLabelText("Invitation code")).toBeNull();
    expect(screen.getByRole("button", { name: "Need an account? Register" })).toBeTruthy();
    expect(screen.getByText("Forgot password?")).toBeTruthy();
  });
  it("marks the sign-in password as an existing credential", () => {
    localStorage.clear();
    render(<Home />);
    fireEvent.click(screen.getByRole("button", { name: "Need an account? Register" }));
    expect(screen.getByRole("button", { name: "Create account" })).toBeTruthy();
    expect(screen.getByPlaceholderText("Password (10+ characters)").getAttribute("autocomplete")).toBe("new-password");
    expect(screen.getByLabelText("Invitation code").getAttribute("autocomplete")).toBe("off");
    expect(screen.getByText("Paste the private code you received, or open its invitation link.")).toBeTruthy();
    expect(screen.getByText("Use a unique password. CommonRoom will never ask for your Google password.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Already registered? Sign in" }));
    expect(screen.getByPlaceholderText("Password (10+ characters)").getAttribute("autocomplete")).toBe("current-password");
    expect(screen.queryByLabelText("Invitation code")).toBeNull();
    expect(screen.queryByText("Use a unique password. CommonRoom will never ask for your Google password.")).toBeNull();
  });
  it("can switch the authentication screen to Chinese and remembers it", () => {
    localStorage.clear();
    render(<Home />);
    fireEvent.click(screen.getByRole("button", { name: "中文" }));
    // In the default Sign in view there is no name field; the Chinese
    // email placeholder proves the language switched.
    expect(screen.getByPlaceholderText("邮箱")).toBeTruthy();
    expect(screen.getByRole("button", { name: "登录" })).toBeTruthy();
    expect(localStorage.getItem("cr_language")).toBe("zh");
  });
});
