import { describe, expect, test } from "bun:test";
import { isAuthenticatedMessengerRoute } from "./messenger-surface";

describe("isAuthenticatedMessengerRoute", () => {
  test("stays off on Facebook login, checkpoint, home, and logged-out messages pages", () => {
    expect(isAuthenticatedMessengerRoute("www.facebook.com", "/login.php", "")).toBe(false);
    expect(isAuthenticatedMessengerRoute("www.facebook.com", "/login/", "c_user=123")).toBe(false);
    expect(isAuthenticatedMessengerRoute("www.facebook.com", "/checkpoint/42/", "c_user=123")).toBe(
      false,
    );
    expect(
      isAuthenticatedMessengerRoute(
        "www.facebook.com",
        "/two_step_verification/two_factor/",
        "c_user=123",
      ),
    ).toBe(false);
    expect(isAuthenticatedMessengerRoute("www.facebook.com", "/", "c_user=123")).toBe(false);
    expect(isAuthenticatedMessengerRoute("www.facebook.com", "/home.php", "c_user=123")).toBe(
      false,
    );
    expect(isAuthenticatedMessengerRoute("www.facebook.com", "/messages", "")).toBe(false);
    expect(isAuthenticatedMessengerRoute("www.facebook.com", "/messages/t/1/", "")).toBe(false);
    expect(
      isAuthenticatedMessengerRoute("www.facebook.com", "/messenger_media/attachment/", ""),
    ).toBe(false);
    expect(
      isAuthenticatedMessengerRoute("www.facebook.com", "/messenger_media_other/", "c_user=123"),
    ).toBe(false);
    expect(isAuthenticatedMessengerRoute("www.facebook.com", "/reg/", "c_user=123")).toBe(false);
    expect(isAuthenticatedMessengerRoute("www.facebook.com", "/r.php", "c_user=123")).toBe(false);
  });

  test("enables authenticated Facebook and Messenger inbox/thread/media routes", () => {
    expect(isAuthenticatedMessengerRoute("www.facebook.com", "/messages", "c_user=123")).toBe(true);
    expect(isAuthenticatedMessengerRoute("www.facebook.com", "/messages/t/42/", "c_user=123")).toBe(
      true,
    );
    expect(
      isAuthenticatedMessengerRoute(
        "www.facebook.com",
        "/messenger_media/attachment/",
        "c_user=123",
      ),
    ).toBe(true);
    expect(
      isAuthenticatedMessengerRoute("www.facebook.com", "/messenger_media", "c_user=123"),
    ).toBe(true);
    expect(isAuthenticatedMessengerRoute("www.facebook.com", "/t/42/", "c_user=123")).toBe(true);
    expect(isAuthenticatedMessengerRoute("www.messenger.com", "/", "c_user=123")).toBe(true);
    expect(isAuthenticatedMessengerRoute("www.messenger.com", "/t/42/", "c_user=123")).toBe(true);
    expect(
      isAuthenticatedMessengerRoute(
        "www.messenger.com",
        "/messenger_media/attachment/",
        "c_user=123",
      ),
    ).toBe(true);
    expect(isAuthenticatedMessengerRoute("www.messenger.com", "/", "")).toBe(false);
    expect(isAuthenticatedMessengerRoute("www.messenger.com", "/checkpoint/", "c_user=123")).toBe(
      false,
    );
  });

  test("gates local test harnesses off explicit auth paths while allowing fixtures", () => {
    expect(isAuthenticatedMessengerRoute("127.0.0.1", "/login.php", "")).toBe(false);
    expect(isAuthenticatedMessengerRoute("127.0.0.1", "/checkpoint/1", "c_user=123")).toBe(false);
    expect(isAuthenticatedMessengerRoute("127.0.0.1", "/messages", "")).toBe(true);
    expect(isAuthenticatedMessengerRoute("", "/tmp/index.html", "")).toBe(true);
  });
});
