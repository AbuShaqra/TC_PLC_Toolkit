// SPDX-License-Identifier: GPL-3.0-only WITH STruCpp-runtime-exception
// Copyright (c) 2026 Autonomy®
// This file is part of the STruC++ Runtime Library and is covered by the
// STruC++ Runtime Library Exception. See COPYING.RUNTIME for details.
/**
 * STruC++ Runtime - ANY / ANY_<type> inputs of a user FUNCTION
 *
 * Such an input is the descriptor `__SYSTEM.AnyType` (C++ `__SYSTEM_ANYTYPE`):
 * the argument's type class (`__SYSTEM.TYPE_CLASS`), its address and its size
 * in bytes, as SIZEOF gives it. Both types are declared here exactly as codegen
 * would emit the ST declarations in src/semantic/any-inputs.ts, which never
 * emits them, so every program and library shares one definition.
 *
 * The descriptor points at the argument, always a variable: the compiler
 * refuses a constant or an expression.
 */

#pragma once

#include <memory>
#include "iec_types.hpp"
#include "iec_var.hpp"
#include "iec_enum.hpp"
#include "iec_ptr.hpp"

namespace strucpp {

enum class __SYSTEM_TYPE_CLASS : DWORD_t {
    TYPE_BOOL = 0,
    TYPE_BIT = 1,
    TYPE_BYTE = 2,
    TYPE_WORD = 3,
    TYPE_DWORD = 4,
    TYPE_LWORD = 5,
    TYPE_SINT = 6,
    TYPE_INT = 7,
    TYPE_DINT = 8,
    TYPE_LINT = 9,
    TYPE_USINT = 10,
    TYPE_UINT = 11,
    TYPE_UDINT = 12,
    TYPE_ULINT = 13,
    TYPE_REAL = 14,
    TYPE_LREAL = 15,
    TYPE_STRING = 16,
    TYPE_WSTRING = 17,
    TYPE_TIME = 18,
    TYPE_DATE = 19,
    TYPE_DATEANDTIME = 20,
    TYPE_TIMEOFDAY = 21,
    TYPE_POINTER = 22,
    TYPE_REFERENCE = 23,
    TYPE_SUBRANGE = 24,
    TYPE_ENUM = 25,
    TYPE_ARRAY = 26,
    TYPE_PARAMS = 27,
    TYPE_USERDEF = 28,
    TYPE_NONE = 29,
    TYPE_ANY = 30,
    TYPE_ANYBIT = 31,
    TYPE_ANYDATE = 32,
    TYPE_ANYINT = 33,
    TYPE_ANYNUM = 34,
    TYPE_ANYREAL = 35,
    TYPE_LAZY = 36,
    TYPE_LTIME = 37,
    TYPE_BITCONST = 38,
    TYPE_UXINT = 39,
    TYPE_XWORD = 40,
    TYPE_XINT = 41,
    TYPE_LDATE = 46,
    TYPE_LDATEANDTIME = 47,
    TYPE_LTIMEOFDAY = 48
};

using IEC___SYSTEM_TYPE_CLASS = IEC_ENUM<__SYSTEM_TYPE_CLASS>;

struct STRUCPP_MAY_ALIAS __SYSTEM_ANYTYPE {
    IEC___SYSTEM_TYPE_CLASS TYPECLASS{};
    IEC_Ptr<BYTE_t> PVALUE = nullptr;
    IEC_DINT DISIZE{};
};

using IEC___SYSTEM_ANYTYPE = __SYSTEM_ANYTYPE;

/** The size of a value of type T as SIZEOF gives it: an IECVar<T> is its T. */
template<typename T>
struct iec_any_size {
    static constexpr DINT_t value = static_cast<DINT_t>(sizeof(T));
};
template<typename T>
struct iec_any_size<IECVar<T>> {
    static constexpr DINT_t value = static_cast<DINT_t>(sizeof(T));
};

/** The descriptor of `v`, of type class `tc`: its address and size. */
template<typename T>
inline __SYSTEM_ANYTYPE iec_any(__SYSTEM_TYPE_CLASS tc, const T& v) noexcept {
    __SYSTEM_ANYTYPE any;
    any.TYPECLASS = tc;
    any.PVALUE = IEC_Ptr<BYTE_t>(
        reinterpret_cast<BYTE_t*>(const_cast<T*>(std::addressof(v))));
    any.DISIZE = iec_any_size<T>::value;
    return any;
}

} // namespace strucpp
