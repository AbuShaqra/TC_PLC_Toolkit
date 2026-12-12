// SPDX-License-Identifier: GPL-3.0-only WITH STruCpp-runtime-exception
// Copyright (c) 2026 Autonomy®
// This file is part of the STruC++ Runtime Library and is covered by the
// STruC++ Runtime Library Exception. See COPYING.RUNTIME for details.
// ============================================================================
// WARNING: KEEP THIS HEADER C++14-CLEAN (see iec_var.hpp for the full rationale).
// ----------------------------------------------------------------------------
// This header is included by strucpp's emitted code, which on some Arduino cores
// (mbed-based: Nano RP2040/33 BLE, Opta, GIGA, Portenta, Edge) is compiled under
// `-std=gnu++14`. Do NOT use C++17/20 features unguarded (no `if constexpr`, no
// `std::trait_v`, no inline variables, no <optional>/<variant>/<string_view>).
// `auto` return-type deduction and generic/`decltype` trailing returns are C++14
// and OK. The <mutex> include + all locks are `#ifdef STRUCPP_THREADED`, so the
// baremetal (Arduino) build never pulls them in. Codegen emits with_lock()
// lambdas with CONCRETE parameter types (not `auto*`) to stay portable.
// ============================================================================

/**
 * @file iec_global.hpp
 * @brief Shared-global wrapper (value + per-global mutex) for VAR_GLOBAL /
 *        VAR_EXTERNAL.
 *
 * A CONFIGURATION `VAR_GLOBAL` is emitted as a `GlobalVar<V>` MEMBER of the
 * configuration — one object bundling the canonical storage (`value`, the real
 * IEC type, e.g. `IEC_BOOL` or a function-block type) with that global's own
 * mutex. A PROGRAM's `VAR_EXTERNAL` reference is emitted as a plain
 * `GlobalVar<V>*` pointing at that single canonical object. There is exactly one
 * mutex per global (it lives on the canonical); locking "through the external
 * pointer" locks the shared canonical.
 *
 *   - NON-THREADED (baremetal / single task): the mutex and locks compile out;
 *     accesses go straight to `value`. Zero overhead.
 *
 *   - STRUCPP_THREADED (openplc-runtime v4): every access (read / write / field
 *     / FB call) is serialized on the global's own mutex — fine-grained, so a
 *     lock is held for exactly one access and never nested with another global's
 *     lock (deadlock-free). Contract: per-access validity (no torn read/write);
 *     conflicts resolve last-writer-in-time. Data-agnostic — scalars, structs,
 *     arrays, and FB instances all work, and different-field writes from
 *     different tasks all survive because they mutate the one shared object.
 *
 * read() returns the real IEC value type — `V` itself, i.e. `IECVar<T>`, NOT the
 * underlying `T`. That matters for deduction: the constrained std-lib templates
 * take one shared parameter for both operands (`template<typename T> T ADD(T, T)`),
 * and locals, literals and composite-global fields all present as `IECVar<T>`.
 * Returning `T` here would make a scalar global the one operand kind that differs,
 * and `ADD(aGlobal, aLocal)` would fail to deduce — implicit conversions are not
 * considered during template argument deduction, so `operator T()` cannot rescue it.
 * Forcing is not part of the value: a forced global is written by the force
 * table (iec_force.hpp) at cycle boundaries, so a copy carries no force, as a
 * detached snapshot should; located globals additionally honor the image
 * forced-slot bitmap.
 */
#ifndef STRUCPP_IEC_GLOBAL_HPP
#define STRUCPP_IEC_GLOBAL_HPP

#include "iec_var.hpp"

#ifdef STRUCPP_THREADED
#include <mutex>
#include <type_traits>
#endif

namespace strucpp {

template <typename V>
class GlobalVar {
   public:
    /** Canonical storage — the real IEC value/instance. Public so the located
     *  binding and debug exports can reach it (e.g. `g.value.raw_ptr()`), and so
     *  with_lock() can hand out a pointer to it. */
    V value;

    GlobalVar() = default;
    /** Forward an initial value to the underlying IEC type. */
    template <typename T>
    explicit GlobalVar(T init) : value(init) {}

    // Non-copyable / non-movable: the mutex is; and a canonical global is a
    // fixed configuration member that nothing copies.
    GlobalVar(const GlobalVar&) = delete;
    GlobalVar& operator=(const GlobalVar&) = delete;

    /** Scalar read: returns the real IEC value type,
     *  deduction-friendly. Only instantiated for scalar globals (codegen uses
     *  with_lock() for structs / arrays / FB instances).
     *
     *  The return type is spelled `V` rather than `auto` on purpose: `auto` let
     *  this silently return the underlying scalar, which is what broke deduction
     *  for every mixed global/local operand pair (see the header note above).
     *
     *  The copy is constructed while `lg` is still in scope, so the snapshot is
     *  taken atomically exactly as a `value.get()` would have been — same single
     *  lock acquisition, same hold duration. */
    V read() const {
#ifdef STRUCPP_THREADED
        std::lock_guard<std::recursive_mutex> lg(mtx_);
#endif
        return value;
    }

    /** Scalar write. */
    template <typename T>
    void write(T v) {
#ifdef STRUCPP_THREADED
        std::lock_guard<std::recursive_mutex> lg(mtx_);
#endif
        value.set(v);
    }

    /** Locked direct access to the canonical, for field / array-element
     *  reads-writes and function-block calls: `f` receives `V*` (a pointer to
     *  `value`) and runs under the global's lock. Returns whatever `f` returns
     *  (a field's real type on reads → deduction-friendly). */
    template <typename F>
    auto with_lock(F&& f) -> decltype(f(static_cast<V*>(nullptr))) {
#ifdef STRUCPP_THREADED
        std::lock_guard<std::recursive_mutex> lg(mtx_);
#endif
        return f(&value);
    }

#ifdef STRUCPP_THREADED
    /** The global's lock, for the debugger and the force table (debug_table.hpp). */
    std::recursive_mutex& mutex() const noexcept { return mtx_; }

   private:
    // Recursive: `s.arr[s.i]` takes it again inside its own with_lock
    mutable std::recursive_mutex mtx_;
#endif
};

/**
 * REF= of `ref` to `target`, which lives in the shared global `global`: under
 * STRUCPP_THREADED the reference keeps that global's lock, and every access
 * through it (iec_ref_lock) takes it.
 */
template <typename R, typename T, typename V,
          typename std::enable_if<
              std::is_convertible<T*, typename R::target_type*>::value, int>::type = 0>
inline void iec_bind_shared(R& ref, T& target, GlobalVar<V>& global) {
#ifdef STRUCPP_THREADED
    ref.bind_shared(target, global.mutex());
#else
    (void)global;
    ref.bind(target);
#endif
}

/** A target of another C++ type (a subrange's): bound as `bind` binds it, without the lock. */
template <typename R, typename T, typename V,
          typename std::enable_if<
              !std::is_convertible<T*, typename R::target_type*>::value, int>::type = 0>
inline void iec_bind_shared(R& ref, T& target, GlobalVar<V>& global) {
    (void)global;
    ref.bind(target);
}

/** `r : REFERENCE TO T := REF(x)` for `x` in the shared global `global`: created bound by iec_bind_shared. */
template <typename R, typename T, typename V>
inline R iec_shared_ref(T& target, GlobalVar<V>& global) {
    R ref;
    iec_bind_shared(ref, target, global);
    return ref;
}

}  // namespace strucpp

#endif  // STRUCPP_IEC_GLOBAL_HPP
