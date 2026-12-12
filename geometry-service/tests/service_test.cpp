// Minimal protocol conformance checks for the native service.
#include <cstdlib>
#include <iostream>
#include <string>

#include "service.hpp"

using nlohmann::json;

static int failures = 0;

static void expect(bool cond, const std::string& what) {
  if (!cond) {
    std::cerr << "FAIL: " << what << '\n';
    ++failures;
  }
}

int main() {
  const auto hello = sparrow::handle(
      json{{"v", 1}, {"id", 7}, {"req", {{"op", "hello"}, {"clientVersion", 1}}}});
  expect(hello["ok"] == true, "hello succeeds");
  expect(hello["id"] == 7, "response echoes the request id");
  expect(hello["result"]["protocolVersion"] == sparrow::kProtocolVersion, "hello reports version");

  const auto wrong = sparrow::handle(json{{"v", 99}, {"id", 1}, {"req", {{"op", "hello"}}}});
  expect(wrong["ok"] == false && wrong["error"]["code"] == "VERSION_MISMATCH",
         "rejects other protocol versions");

  const auto later = sparrow::handle(
      json{{"v", 1}, {"id", 2}, {"req", {{"op", "extrude"}}}});
  expect(later["error"]["code"] == "UNSUPPORTED", "known but unported ops are UNSUPPORTED");

  const auto bogus = sparrow::handle(json{{"v", 1}, {"id", 3}, {"req", {{"op", "explode"}}}});
  expect(bogus["error"]["code"] == "BAD_REQUEST", "unknown ops are BAD_REQUEST");

  const auto junk = sparrow::handle(json::array());
  expect(junk["error"]["code"] == "BAD_REQUEST", "malformed envelopes are BAD_REQUEST");

  if (failures == 0) std::cout << "all native service checks passed\n";
  return failures == 0 ? EXIT_SUCCESS : EXIT_FAILURE;
}
