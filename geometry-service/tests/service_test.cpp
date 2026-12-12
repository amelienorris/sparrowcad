// Protocol checks for the native service. The full modeling conformance suite
// is shared with the WebAssembly service and runs from TypeScript
// (packages/protocol/src/native.test.ts); these cover the C++ side alone.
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

static json req(sparrow::Service& s, int id, json body) {
  return s.handle(json{{"v", 1}, {"id", id}, {"req", std::move(body)}});
}

int main() {
  sparrow::Service s;
  const auto hello = req(s, 7, {{"op", "hello"}, {"clientVersion", 1}});
  expect(hello["ok"] == true, "hello succeeds");
  expect(hello["id"] == 7, "response echoes the request id");
  expect(hello["result"]["protocolVersion"] == sparrow::kProtocolVersion, "hello reports version");

  const auto wrong = s.handle(json{{"v", 99}, {"id", 1}, {"req", {{"op", "hello"}}}});
  expect(wrong["ok"] == false && wrong["error"]["code"] == "VERSION_MISMATCH",
         "rejects other protocol versions");

  const auto bad = req(s, 2, {{"op", "extrude"}});
  expect(bad["error"]["code"] == "BAD_REQUEST", "malformed extrude is BAD_REQUEST");

  const auto bogus = req(s, 3, {{"op", "explode"}});
  expect(bogus["error"]["code"] == "BAD_REQUEST", "unknown ops are BAD_REQUEST");

  const auto junk = s.handle(json::array());
  expect(junk["error"]["code"] == "BAD_REQUEST", "malformed envelopes are BAD_REQUEST");

  const json box = {{"op", "extrude"},
                    {"profile",
                     {{"kind", "polygon"},
                      {"plane", "XY"},
                      {"points", {{0, 0}, {40, 0}, {40, 20}, {0, 20}}}}},
                    {"depth", 10},
                    {"direction", "one"}};
  const auto ex = req(s, 4, box);
  if (sparrow::Service::hasKernel()) {
    expect(ex["ok"] == true, "extrudes a box");
    const auto m = req(s, 5, {{"op", "measure"}, {"shape", ex["result"]["shape"]}});
    expect(std::abs(m["result"]["volume"].get<double>() - 8000) < 1e-6, "box volume is 8000");
    const auto missing = req(s, 6, {{"op", "measure"}, {"shape", "nope"}});
    expect(missing["error"]["code"] == "NOT_FOUND", "unknown shapes are NOT_FOUND");
  } else {
    expect(ex["error"]["code"] == "UNSUPPORTED", "without OCCT, modeling ops are UNSUPPORTED");
  }

  if (failures == 0) std::cout << "all native service checks passed\n";
  return failures == 0 ? EXIT_SUCCESS : EXIT_FAILURE;
}
