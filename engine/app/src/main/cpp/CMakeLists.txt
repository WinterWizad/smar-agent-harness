cmake_minimum_required(VERSION 3.22.1)
project(smarpty C)

add_library(smarpty SHARED pty_bridge.c)
target_compile_definitions(smarpty PRIVATE _GNU_SOURCE)
