cmake_minimum_required(VERSION 3.24)
project(sparrowcad_geometry VERSION 0.0.0 LANGUAGES CXX)

# Native geometry service. Speaks the same protocol as the WebAssembly
# service (packages/protocol/src/messages.ts), as newline-delimited JSON on
# stdin/stdout. The desktop app will run it as a sidecar process.
#
# Open CASCADE, planegcs and Manifold get linked here as each op moves over.
# Until then every modeling op answers UNSUPPORTED, and the app keeps using
# the WebAssembly service.

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

option(SPARROW_SANITIZE "Build with AddressSanitizer and UBSan" OFF)
option(SPARROW_BUILD_TESTS "Build tests" ON)

include(FetchContent)
FetchContent_Declare(
  json
  URL https://github.com/nlohmann/json/releases/download/v3.12.0/json.tar.xz
  URL_HASH SHA256=42f6e95cad6ec532fd372391373363b62a14af6d771056dbfc86160e6dfff7aa
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_MakeAvailable(json)

add_library(sparrow_geometry_core src/service.cpp)
target_include_directories(sparrow_geometry_core PUBLIC src)
target_link_libraries(sparrow_geometry_core PUBLIC nlohmann_json::nlohmann_json)

if(MSVC)
  target_compile_options(sparrow_geometry_core PRIVATE /W4)
else()
  target_compile_options(sparrow_geometry_core PRIVATE -Wall -Wextra -Wpedantic)
endif()

if(SPARROW_SANITIZE AND NOT MSVC)
  add_compile_options(-fsanitize=address,undefined -fno-omit-frame-pointer)
  add_link_options(-fsanitize=address,undefined)
  target_compile_options(sparrow_geometry_core PRIVATE -fsanitize=address,undefined -fno-omit-frame-pointer)
  target_link_options(sparrow_geometry_core PUBLIC -fsanitize=address,undefined)
endif()

add_executable(sparrow-geometry src/main.cpp)
target_link_libraries(sparrow-geometry PRIVATE sparrow_geometry_core)

if(SPARROW_BUILD_TESTS)
  enable_testing()
  add_executable(service_test tests/service_test.cpp)
  target_link_libraries(service_test PRIVATE sparrow_geometry_core)
  add_test(NAME service_test COMMAND service_test)
endif()
