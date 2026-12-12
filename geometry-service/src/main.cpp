// sparrow-geometry: reads one JSON request envelope per line on stdin and
// writes one response envelope per line on stdout. Logs go to stderr.
#include <iostream>
#include <string>

#include "service.hpp"

int main() {
  std::ios::sync_with_stdio(false);
  // Responses own stdout. Anything else that writes to std::cout (Open
  // CASCADE's message printers, for one) goes to stderr instead.
  std::ostream out(std::cout.rdbuf());
  std::cout.rdbuf(std::cerr.rdbuf());
  sparrow::Service service;
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    nlohmann::json response;
    try {
      response = service.handle(nlohmann::json::parse(line));
    } catch (const nlohmann::json::parse_error& e) {
      response = {{"v", sparrow::kProtocolVersion},
                  {"id", nullptr},
                  {"ok", false},
                  {"error", {{"code", "BAD_REQUEST"}, {"message", e.what()}}}};
    }
    out << response.dump() << '\n' << std::flush;
  }
  return 0;
}
