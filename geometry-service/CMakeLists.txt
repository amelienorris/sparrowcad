cmake_minimum_required(VERSION 3.24)
project(sparrowcad_geometry VERSION 0.0.0 LANGUAGES CXX)

# Native geometry service. Speaks the same protocol as the WebAssembly
# service (packages/protocol/src/messages.ts), as newline-delimited JSON on
# stdin/stdout. The desktop app will run it as a sidecar process.
#
# Modeling ops need Open CASCADE (LGPL-2.1 with exception, linked
# dynamically). Without it the service still builds, answers hello, and reports
# every modeling op as UNSUPPORTED, so the app keeps using the WebAssembly
# service.

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

option(SPARROW_SANITIZE "Build with AddressSanitizer and UBSan" OFF)
option(SPARROW_BUILD_TESTS "Build tests" ON)
set(SPARROW_WITH_OCCT "AUTO" CACHE STRING "Use Open CASCADE: ON, OFF or AUTO (when found)")

include(FetchContent)
FetchContent_Declare(
  json
  URL https://github.com/nlohmann/json/releases/download/v3.12.0/json.tar.xz
  URL_HASH SHA256=42f6e95cad6ec532fd372391373363b62a14af6d771056dbfc86160e6dfff7aa
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_MakeAvailable(json)

add_library(sparrow_geometry_core src/service.cpp src/validate.cpp)
target_include_directories(sparrow_geometry_core PUBLIC src)
target_link_libraries(sparrow_geometry_core PUBLIC nlohmann_json::nlohmann_json)

if(NOT SPARROW_WITH_OCCT STREQUAL "OFF")
  if(SPARROW_WITH_OCCT STREQUAL "ON")
    find_package(OpenCASCADE CONFIG REQUIRED)
  else()
    find_package(OpenCASCADE CONFIG QUIET)
  endif()
endif()
if(OpenCASCADE_FOUND)
  message(STATUS "Open CASCADE ${OpenCASCADE_VERSION}: modeling ops enabled")
  # Toolkit names changed in 7.8 (TKSTEP -> TKDESTEP, TKSTL -> TKDESTL).
  set(_occt_libs TKernel TKMath TKG2d TKG3d TKGeomBase TKBRep TKGeomAlgo TKTopAlgo TKPrim
      TKBO TKBool TKFillet TKOffset TKShHealing TKMesh TKXSBase TKHLR)
  foreach(_pair "TKDESTEP;TKSTEP" "TKDESTL;TKSTL")
    list(GET _pair 0 _new)
    list(GET _pair 1 _old)
    if(TARGET ${_new})
      list(APPEND _occt_libs ${_new})
    else()
      list(APPEND _occt_libs ${_old})
    endif()
  endforeach()
  target_sources(sparrow_geometry_core PRIVATE src/kernel.cpp src/naming.cpp)
  target_include_directories(sparrow_geometry_core SYSTEM PRIVATE ${OpenCASCADE_INCLUDE_DIR})
  target_link_libraries(sparrow_geometry_core PRIVATE ${_occt_libs})
  target_compile_definitions(sparrow_geometry_core PUBLIC SPARROW_HAS_OCCT)
else()
  message(STATUS "Open CASCADE not found: modeling ops answer UNSUPPORTED")
endif()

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
if(MSVC)
  # Windows' newer heap: Open CASCADE makes very many small allocations.
  target_sources(sparrow-geometry PRIVATE src/sparrow-geometry.manifest)
endif()

if(SPARROW_BUILD_TESTS)
  enable_testing()
  add_executable(service_test tests/service_test.cpp)
  target_link_libraries(service_test PRIVATE sparrow_geometry_core)
  add_test(NAME service_test COMMAND service_test)
endif()

# Installing stages a self-contained copy for the desktop installers:
# sparrow-geometry plus the shared libraries it needs (Open CASCADE, TBB, ...)
# in one folder, found next to the binary at run time. System libraries stay
# out. Used by .github/workflows/installers.yml:
#   cmake --install geometry-service/build --prefix apps/desktop/src-tauri/native
if(UNIX AND NOT APPLE)
  set_target_properties(sparrow-geometry PROPERTIES INSTALL_RPATH "$ORIGIN")
  # RPATH, unlike the default RUNPATH, also applies to the libraries' own
  # dependencies.
  target_link_options(sparrow-geometry PRIVATE "LINKER:--disable-new-dtags")
endif()
set(SPARROW_DEP_DIRS "" CACHE STRING "Extra folders to search for shared libraries when installing")
install(TARGETS sparrow-geometry
  RUNTIME_DEPENDENCIES
    DIRECTORIES ${SPARROW_DEP_DIRS}
    PRE_EXCLUDE_REGEXES
      "^api-ms-" "^ext-ms-"
      # glibc, the C++ runtime and the loader are part of every Linux system.
      "^ld-linux" "^libc\\.so" "^libm\\.so" "^libdl\\.so" "^librt\\.so" "^libpthread\\.so"
      "^libstdc\\+\\+\\.so" "^libgcc_s\\.so"
    POST_EXCLUDE_REGEXES
      ".*[Ss]ystem32/.*" "^/usr/lib/system/" "^/System/"
  RUNTIME DESTINATION .
  LIBRARY DESTINATION .
  FRAMEWORK DESTINATION .
)
if(APPLE)
  # Homebrew's libraries refer to each other by their full Homebrew paths.
  install(CODE "execute_process(
    COMMAND bash \"${CMAKE_CURRENT_SOURCE_DIR}/relocate-macos.sh\" \"\${CMAKE_INSTALL_PREFIX}\"
    COMMAND_ERROR_IS_FATAL ANY)")
endif()
