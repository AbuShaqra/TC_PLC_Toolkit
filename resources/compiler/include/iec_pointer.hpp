// SPDX-License-Identifier: GPL-3.0-only WITH STruCpp-runtime-exception
// Copyright (c) 2025 Autonomy®
// This file is part of the STruC++ Runtime Library and is covered by the
// STruC++ Runtime Library Exception. See COPYING.RUNTIME for details.
/**
 * STruC++ Runtime - IEC Reference Types (REF_TO, REFERENCE_TO)
 *
 * This header provides IEC 61131-3 reference types:
 * - REF_TO: Explicit-dereference reference (nullable pointer)
 * - REFERENCE_TO: Implicit-dereference reference (CODESYS compatibility)
 * - REF() operator to get reference to a variable
 * - NULL value for uninitialized REF_TO
 * - NullReferenceException for null dereference errors
 *
 * Design decisions:
 * - References are NOT forceable (unlike IECVar<T>)
 * - Writes through references land in the target; a forced target gets its
 *   forced value back at the next cycle boundary (iec_force.hpp)
 * - Null dereference throws NullReferenceException
 * - REFERENCE_TO cannot be NULL (must always be bound)
 *
 * Example ST code (REF_TO):
 *   VAR
 *       V1, V2 : INT;
 *       rV : REF_TO INT;
 *   END_VAR
 *
 *   rV := REF(V2);      // Get reference to V2
 *   rV^ := 12;          // Assign 12 to V2 via reference
 *   V1 := rV^;          // Read V2 via reference
 *
 *   IF rV <> NULL THEN  // Null check
 *       rV^ := 42;
 *   END_IF;
 *
 * Example ST code (REFERENCE_TO):
 *   VAR
 *       target : INT := 10;
 *       ref : REFERENCE_TO INT := target;  // Must be initialized
 *   END_VAR
 *
 *   ref := 42;          // Implicit write to target
 *   x := ref;           // Implicit read from target
 *   ref REF= other;     // Rebind to different variable
 */

#pragma once

#include <cstddef>
#include <cstring>
#include <type_traits>
#include <utility>
#include "iec_fault.hpp"
#if STRUCPP_HAS_EXCEPTIONS
#include <stdexcept>
#include <string>
#endif
#include "iec_var.hpp"
#ifdef STRUCPP_THREADED
#include <mutex>
#endif

namespace strucpp {

// =============================================================================
// Null Reference Exception
// =============================================================================

#if STRUCPP_HAS_EXCEPTIONS
/**
 * Exception thrown when dereferencing a NULL reference.
 * The runtime catches this and stops execution of the affected POU.
 */
class NullReferenceException : public std::runtime_error {
    /** ", task FAST" for the task running on this thread, if one is named. */
    static std::string task_suffix() {
        const char* task = iec_current_task_slot();
        return task != nullptr ? std::string(", task ") + task : std::string();
    }
public:
    NullReferenceException()
        : std::runtime_error("Null reference dereference" + task_suffix()) {}

    explicit NullReferenceException(const char* context)
        : std::runtime_error(std::string("Null reference dereference in ") + context + task_suffix()) {}

    explicit NullReferenceException(const std::string& context)
        : std::runtime_error("Null reference dereference in " + context + task_suffix()) {}
};
#endif

// =============================================================================
// IEC NULL Constant
// =============================================================================

/**
 * IEC NULL pointer constant.
 * Used to indicate no address / uninitialized pointer.
 */
constexpr std::nullptr_t IEC_NULL = nullptr;

// =============================================================================
// REF_TO Type (Explicit Dereference)
// =============================================================================

template<typename T> class IEC_REF_TO;
namespace detail {
template<typename T>
struct null_deref<IEC_REF_TO<T>> {
    static constexpr const char* text = "Null reference dereference";
};
}  // namespace detail
template<typename T> class IEC_REFERENCE_TO;
template<typename T> class IEC_Ptr;

/**
 * Marks the target of a REFERENCE TO or REF_TO as a variable C++ holds as its
 * raw T, not in an IECVar<T> (a subrange's): `IEC_REFERENCE_TO<IEC_RAW<SRT>>`
 * binds, and `IEC_REF_TO<IEC_RAW<SRT>>` points at, the `SRT` variable itself.
 * Never instantiated.
 */
template<typename T> struct IEC_RAW;

template<size_t MaxLen> class IECString;
template<size_t MaxLen> class IECWString;
template<size_t MaxLen> class IECStringVar;
template<size_t MaxLen> class IECWStringVar;
template<typename EnumType> class IEC_ENUM_Var;

namespace detail {
/**
 * T is a class a variable holds as itself, not in an IECVar<T>: a STRUCT or
 * a function block (a string value, an IECVar or a reference wrapper is not).
 */
template<typename T> struct stored_directly : std::is_class<T> {};
template<typename U> struct stored_directly<IECVar<U>> : std::false_type {};
template<size_t N> struct stored_directly<IECString<N>> : std::false_type {};
template<size_t N> struct stored_directly<IECWString<N>> : std::false_type {};
template<size_t N> struct stored_directly<IECStringVar<N>> : std::false_type {};
template<size_t N> struct stored_directly<IECWStringVar<N>> : std::false_type {};
template<typename U> struct stored_directly<IEC_REF_TO<U>> : std::false_type {};
template<typename U> struct stored_directly<IEC_REFERENCE_TO<U>> : std::false_type {};
template<typename U> struct stored_directly<IEC_Ptr<U>> : std::false_type {};
template<typename E> struct stored_directly<IEC_ENUM_Var<E>> : std::false_type {};
/** A 32-bit TIME, DATE, TOD or DT lives in an IECVar, as a number does. */
template<int K> struct stored_directly<IecTemporal32<K>> : std::false_type {};

/**
 * The variable holding a T: T itself when stored directly, IECStringVar /
 * IECWStringVar for a string, IEC_ENUM_Var for an enumeration, else IECVar<T>.
 */
template<typename T, bool IsEnum = std::is_enum<T>::value> struct value_target {
    using type = typename std::conditional<stored_directly<T>::value, T, IECVar<T>>::type;
};
template<typename T> struct value_target<T, true> { using type = IEC_ENUM_Var<T>; };
template<size_t N> struct value_target<IECString<N>, false> { using type = IECStringVar<N>; };
template<size_t N> struct value_target<IECWString<N>, false> { using type = IECWStringVar<N>; };

/**
 * The object a REF_TO T points at. A value lives in an IECVar<T>, a STRUCT or
 * function block in itself; a reference or pointer variable is the
 * IEC_REF_TO / IEC_REFERENCE_TO / IEC_Ptr object itself, so REF_TO REF_TO INT
 * points at an IEC_REF_TO<INT_t>.
 */
template<typename T> struct ref_target { using type = typename value_target<T>::type; };
template<typename U> struct ref_target<IEC_REF_TO<U>> { using type = IEC_REF_TO<U>; };
template<typename U> struct ref_target<IEC_REFERENCE_TO<U>> { using type = IEC_REFERENCE_TO<U>; };
template<typename U> struct ref_target<IEC_Ptr<U>> { using type = IEC_Ptr<U>; };
template<typename U> struct ref_target<IEC_RAW<U>> { using type = U; };

/** The value a REFERENCE TO or REF_TO T reads and writes: T, or U for IEC_RAW<U>. */
template<typename T> struct ref_value { using type = T; };
template<typename U> struct ref_value<IEC_RAW<U>> { using type = U; };

/** T is an IEC_REFERENCE_TO, which bind() takes by what it is bound to. */
template<typename T> struct is_reference_to : std::false_type {};
template<typename U> struct is_reference_to<IEC_REFERENCE_TO<U>> : std::true_type {};
}  // namespace detail

/**
 * REF_TO pointer type for IEC 61131-3.
 * Wraps a pointer to an IECVar<T> with null checking.
 *
 * Note: References themselves are NOT forceable.
 * Writes through references land in the target, as any write does.
 *
 * @tparam T The underlying value type (e.g., INT_t, REAL_t), or IEC_RAW<U>
 *           for a variable C++ holds as its raw U, as a subrange is
 */
template<typename T>
class IEC_REF_TO {
public:
    /** The value read and written through the reference (U for IEC_RAW<U>). */
    using value_type = typename detail::ref_value<T>::type;
    /**
     * What the reference points at: IECVar<T>, T itself for a reference or
     * pointer, or the raw U of IEC_RAW<U>.
     */
    using target_type = typename detail::ref_target<T>::type;
    using pointer_type = target_type*;

private:
    pointer_type ptr_;

public:
    /**
     * Default constructor - initializes to NULL
     */
    IEC_REF_TO() noexcept : ptr_(nullptr) {}

    /**
     * Constructor from pointer to IECVar
     */
    explicit IEC_REF_TO(pointer_type p) noexcept : ptr_(p) {}

    /**
     * `ADR(x)` passed to a REF_TO input or compared with a REF_TO: a pointer
     * converting to pointer_type (its own, or a derived function block's)
     * converts implicitly, so a literal 0 still reaches only the nullptr
     * constructor.
     */
    template<typename P,
             typename std::enable_if<std::is_pointer<P>::value &&
                                         std::is_convertible<P, pointer_type>::value,
                                     int>::type = 0>
    IEC_REF_TO(P p) noexcept : ptr_(p) {}

    /**
     * Constructor from nullptr (NULL)
     */
    IEC_REF_TO(std::nullptr_t) noexcept : ptr_(nullptr) {}

    /** `R(0)` in a constructor's initializer list: NULL (exactly an int, explicit). */
    template<typename I, typename std::enable_if<std::is_same<I, int>::value, int>::type = 0>
    explicit IEC_REF_TO(I zero) noexcept
        : ptr_(reinterpret_cast<pointer_type>(static_cast<std::uintptr_t>(zero))) {}

    /**
     * Constructor from an integer address (e.g. a __XWORD temp produced by
     * REF_LINK()). The address is reinterpreted as the wrapped IECVar<T>*;
     * it must originate from REF_LINK()/ADR() of a matching variable.
     */
    explicit IEC_REF_TO(std::uintptr_t addr) noexcept
        : ptr_(reinterpret_cast<pointer_type>(addr)) {}

    // Copy and move constructors/assignment - default is fine
    IEC_REF_TO(const IEC_REF_TO&) = default;
    IEC_REF_TO(IEC_REF_TO&&) = default;
    IEC_REF_TO& operator=(const IEC_REF_TO&) = default;
    IEC_REF_TO& operator=(IEC_REF_TO&&) = default;

    /**
     * A REF_TO a derived function block converts to a REF_TO its base
     * (TwinCAT). Judged on U's target, so an IEC_RAW<U> (never complete) is
     * never asked whether it derives.
     */
    template<typename U,
             typename std::enable_if<std::is_base_of<target_type,
                                                     typename detail::ref_target<U>::type>::value,
                                     int>::type = 0>
    IEC_REF_TO(const IEC_REF_TO<U>& other) noexcept : ptr_(other.get()) {}

    template<typename U,
             typename std::enable_if<std::is_base_of<target_type,
                                                     typename detail::ref_target<U>::type>::value,
                                     int>::type = 0>
    IEC_REF_TO& operator=(const IEC_REF_TO<U>& other) noexcept {
        ptr_ = other.get();
        return *this;
    }

    /**
     * Get the pointer (for internal use)
     */
    pointer_type get() const noexcept { return ptr_; }

    /**
     * Set the pointer
     */
    void set(pointer_type p) noexcept { ptr_ = p; }

    /**
     * Check if pointer is NULL
     */
    bool is_null() const noexcept { return ptr_ == nullptr; }

    /**
     * Dereference - throws NullReferenceException if NULL
     * Used by generated code for ^ operator and DREF() function
     */
    target_type& deref() {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (ptr_ == nullptr) {
#if STRUCPP_HAS_EXCEPTIONS
            throw NullReferenceException();
#else
            iec_runtime_fault(IecFault::NullReference);
#endif
        }
#else
        (void)0;
#endif
        return *ptr_;
    }

    const target_type& deref() const {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (ptr_ == nullptr) {
#if STRUCPP_HAS_EXCEPTIONS
            throw NullReferenceException();
#else
            iec_runtime_fault(IecFault::NullReference);
#endif
        }
#else
        (void)0;
#endif
        return *ptr_;
    }

    /**
     * Dereference with context for better error messages
     */
    target_type& deref(const char* context) {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (ptr_ == nullptr) {
#if STRUCPP_HAS_EXCEPTIONS
            throw NullReferenceException(context);
#else
            iec_runtime_fault(IecFault::NullReference, context);
#endif
        }
#else
        (void)context;
#endif
        return *ptr_;
    }

    const target_type& deref(const char* context) const {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (ptr_ == nullptr) {
#if STRUCPP_HAS_EXCEPTIONS
            throw NullReferenceException(context);
#else
            iec_runtime_fault(IecFault::NullReference, context);
#endif
        }
#else
        (void)context;
#endif
        return *ptr_;
    }

    // =========================================================================
    // Operators
    // =========================================================================

    /**
     * Assignment from pointer
     */
    IEC_REF_TO& operator=(pointer_type p) noexcept {
        set(p);
        return *this;
    }

    /**
     * Assignment from nullptr (NULL)
     */
    IEC_REF_TO& operator=(std::nullptr_t) noexcept {
        set(nullptr);
        return *this;
    }

    /**
     * Assignment from an integer address (e.g. `ref := _TMP` where the temp is
     * a __XWORD produced by REF_LINK()). The address is reinterpreted as the
     * wrapped IECVar<T>*.
     */
    IEC_REF_TO& operator=(std::uintptr_t addr) noexcept {
        set(reinterpret_cast<pointer_type>(addr));
        return *this;
    }

    /**
     * The literal `0` (`r := 0`, `fb(r := 0)`, a STRUCT member's `:= 0`): NULL.
     * Exactly an int (no conversion from another integer), so `r := lint_var`
     * still takes the uintptr_t overload unambiguously.
     */
    template<typename I, typename std::enable_if<std::is_same<I, int>::value, int>::type = 0>
    IEC_REF_TO& operator=(I zero) noexcept {
        set(reinterpret_cast<pointer_type>(static_cast<std::uintptr_t>(zero)));
        return *this;
    }

    /**
     * Dereference operator (*) - same as deref()
     */
    target_type& operator*() {
        return deref();
    }

    const target_type& operator*() const {
        return deref();
    }

    /**
     * Arrow operator for accessing IECVar methods
     * Also throws NullReferenceException if NULL
     */
    pointer_type operator->() {
        if (ptr_ == nullptr) {
#if STRUCPP_HAS_EXCEPTIONS
            throw NullReferenceException();
#else
            iec_runtime_fault(IecFault::NullReference);
#endif
        }
        return ptr_;
    }

    const target_type* operator->() const {
        if (ptr_ == nullptr) {
#if STRUCPP_HAS_EXCEPTIONS
            throw NullReferenceException();
#else
            iec_runtime_fault(IecFault::NullReference);
#endif
        }
        return ptr_;
    }

    /**
     * Comparison with nullptr (NULL)
     */
    bool operator==(std::nullptr_t) const noexcept {
        return is_null();
    }

    bool operator!=(std::nullptr_t) const noexcept {
        return !is_null();
    }

    /**
     * Comparison with another pointer
     */
    bool operator==(const IEC_REF_TO& other) const noexcept {
        return ptr_ == other.ptr_;
    }

    bool operator!=(const IEC_REF_TO& other) const noexcept {
        return ptr_ != other.ptr_;
    }

    /**
     * Implicit conversion to bool (for null checks)
     * Returns true if pointer is not NULL
     */
    explicit operator bool() const noexcept {
        return !is_null();
    }
};

// =============================================================================
// REFERENCE_TO Type (Implicit Dereference)
// =============================================================================

/**
 * REFERENCE_TO type with implicit dereferencing.
 * Unlike REF_TO, this type automatically dereferences on value access.
 *
 * Conceptually always bound; default-constructs unbound (nullptr) only so
 * the variable can be declared before being bound. Must be bound (via the
 * REF= operator / bind(), or by the call for a VAR_INPUT) before any read or
 * write — accessing it unbound raises the NullReference fault, as a NULL
 * REF_TO dereference does.
 *
 * @tparam T The underlying value type (e.g., INT_t, REAL_t), or IEC_RAW<U>
 *           for a variable C++ holds as its raw U, as a subrange is
 */
template<typename T>
class IEC_REFERENCE_TO {
public:
    /** The value read and written through the reference (U for IEC_RAW<U>). */
    using value_type = typename detail::ref_value<T>::type;
    /**
     * What the reference is bound to: IECVar<T>, a STRUCT / function block
     * itself, a pointer variable itself, or the raw U of IEC_RAW<U>.
     */
    using target_type = typename detail::ref_target<T>::type;
    using pointer_type = target_type*;

private:
    pointer_type ptr_;
#ifdef STRUCPP_THREADED
    /** The lock of the shared global the target lives in (bind_shared), or null. */
    std::recursive_mutex* lock_ = nullptr;
#endif

public:
    /**
     * Default constructor - unbound (ptr_ == nullptr).
     *
     * IEC 61131-3 REFERENCE TO is conceptually "always bound", but a
     * variable of this type must still be *declarable* before it is bound
     * (e.g. an uninitialized FB member or local that is bound later via the
     * REF= operator inside the POU body, or an FB input bound by a call).
     * The generated code default-constructs such members, so a usable
     * default ctor is required.
     *
     * Reading or writing an unbound REFERENCE TO raises the NullReference
     * fault (see bound()).
     */
    IEC_REFERENCE_TO() noexcept : ptr_(nullptr) {}

    /**
     * Constructor - initialize bound to a variable (REFERENCE TO X := target)
     */
    explicit IEC_REFERENCE_TO(target_type& var) noexcept : ptr_(&var) {}

    // Copy/move - default is fine
    IEC_REFERENCE_TO(const IEC_REFERENCE_TO&) = default;
    IEC_REFERENCE_TO(IEC_REFERENCE_TO&&) = default;
    IEC_REFERENCE_TO& operator=(const IEC_REFERENCE_TO&) = default;
    IEC_REFERENCE_TO& operator=(IEC_REFERENCE_TO&&) = default;

    /** A reference to a derived function block binds to its base (TwinCAT). */
    template<typename U,
             typename std::enable_if<std::is_base_of<target_type, U>::value, int>::type = 0>
    IEC_REFERENCE_TO(const IEC_REFERENCE_TO<U>& other) noexcept
        : ptr_(other.is_null()
              ? nullptr
              : const_cast<target_type*>(
                    static_cast<const target_type*>(&other.target()))) {
#ifdef STRUCPP_THREADED
        lock_ = other.shared_lock();
#endif
    }

    template<typename U,
             typename std::enable_if<std::is_base_of<target_type, U>::value, int>::type = 0>
    void bind(const IEC_REFERENCE_TO<U>& other) noexcept {
        ptr_ = other.is_null()
            ? nullptr
            : const_cast<target_type*>(
                  static_cast<const target_type*>(&other.target()));
#ifdef STRUCPP_THREADED
        lock_ = other.shared_lock();
#endif
    }

    template<typename U,
             typename std::enable_if<std::is_base_of<target_type, U>::value, int>::type = 0>
    IEC_REFERENCE_TO& operator=(const IEC_REFERENCE_TO<U>& other) noexcept {
        bind(other);
        return *this;
    }

    /**
     * Bind to a new variable (REF= operator)
     */
    void bind(target_type& var) noexcept {
        ptr_ = &var;
#ifdef STRUCPP_THREADED
        lock_ = nullptr;
#endif
    }
    /** Bind to a member inside a property getter, which C++ sees as const. */
    void bind(const target_type& var) noexcept {
        ptr_ = const_cast<target_type*>(&var);
#ifdef STRUCPP_THREADED
        lock_ = nullptr;
#endif
    }
    /**
     * A variable of another C++ type would bind a converted temporary, so reads
     * and writes would miss the variable: refused at compile time instead.
     */
    template<typename U,
             typename std::enable_if<
                 !std::is_same<U, target_type>::value &&
                 !std::is_base_of<target_type, U>::value &&
                 !std::is_convertible<U&, target_type&>::value &&
                 !detail::is_reference_to<U>::value, int>::type = 0>
    void bind(const U& var) = delete;

    /**
     * Bind to what another reference is bound to (REF= from a reference).
     */
    void bind(const IEC_REFERENCE_TO& other) noexcept {
        ptr_ = other.ptr_;
#ifdef STRUCPP_THREADED
        lock_ = other.lock_;
#endif
    }

#ifdef STRUCPP_THREADED
    /** Bind to `var`, which lives in the shared global whose lock is `lock`. */
    void bind_shared(target_type& var, std::recursive_mutex& lock) noexcept {
        ptr_ = &var;
        lock_ = &lock;
    }

    /** The lock of the shared global the target lives in, or null. */
    std::recursive_mutex* shared_lock() const noexcept { return lock_; }
#endif

    /**
     * Run `f` on a pointer to the target, under the lock of the shared global
     * it lives in when it was bound by bind_shared. Returns what `f` returns.
     */
    template<typename F>
    auto with_lock(F&& f) const -> decltype(f(static_cast<target_type*>(nullptr))) {
#ifdef STRUCPP_THREADED
        if (lock_ != nullptr) {
            std::lock_guard<std::recursive_mutex> lg(*lock_);
            return f(&bound());
        }
#endif
        return f(&bound());
    }

    /**
     * Check if the reference is unbound
     */
    bool is_null() const noexcept { return ptr_ == nullptr; }

    /**
     * Implicit value access (get) - reads from target
     */
    value_type get() const { return read(holds_itself{}); }

    /**
     * Implicit value assignment (set) - writes to target
     * Writes the target, as any write does
     */
    void set(const value_type& value) { write(value, holds_itself{}); }

    /**
     * Get underlying IECVar reference
     */
    target_type& target() { return bound(); }
    const target_type& target() const { return bound(); }

private:
    /** The target is the T itself (a pointer, STRUCT or FB), not an IECVar<T> around it. */
    using holds_itself = std::is_same<target_type, value_type>;
    value_type read(std::true_type) const { return bound(); }
    value_type read(std::false_type) const { return bound().get(); }
    void write(const value_type& value, std::true_type) { bound() = value; }
    void write(const value_type& value, std::false_type) { bound().set(value); }

    /**
     * The bound target; an unbound reference raises the NullReference fault
     */
    target_type& bound() const {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (ptr_ == nullptr) {
#if STRUCPP_HAS_EXCEPTIONS
            throw NullReferenceException("REFERENCE TO");
#else
            iec_runtime_fault(IecFault::NullReference, "REFERENCE TO");
#endif
        }
#endif
        return *ptr_;
    }

public:

    // =========================================================================
    // Operators
    // =========================================================================

    /**
     * Assignment operator writes through to target
     */
    IEC_REFERENCE_TO& operator=(const value_type& value) {
        set(value);
        return *this;
    }

    /**
     * Implicit conversion to value type for reading
     */
    operator value_type() const { return get(); }

    /**
     * A REFERENCE TO a pointer (`REFERENCE TO POINTER TO INT`): `r^` reaches
     * the target of the pointer the reference is bound to, and `!r` tests that
     * pointer for NULL (an unbound reference faults first).
     */
    template<typename U = target_type>
    auto operator*() const -> decltype(*std::declval<U&>()) { return *bound(); }
    template<typename U = target_type>
    auto operator!() const -> decltype(!std::declval<U&>()) { return !bound(); }

    /** An element of the ARRAY the reference is bound to (`s.ra[i]` through a STRUCT member). */
    template<typename U = target_type, typename... I>
    auto at(I... idx) const -> decltype(std::declval<U&>().at(idx...)) {
        return bound().at(idx...);
    }

    // Arithmetic compound assignment operators (write through to target)
    IEC_REFERENCE_TO& operator+=(const value_type& v) {
        set(get() + v);
        return *this;
    }

    IEC_REFERENCE_TO& operator-=(const value_type& v) {
        set(get() - v);
        return *this;
    }

    IEC_REFERENCE_TO& operator*=(const value_type& v) {
        set(get() * v);
        return *this;
    }

    IEC_REFERENCE_TO& operator/=(const value_type& v) {
        set(get() / v);
        return *this;
    }
};

// =============================================================================
// VAR_IN_OUT of a function block (bound by reference at each call)
// =============================================================================

/**
 * After a function block is copied: when `src` (of `other`) refers into
 * `other`, `ref` (of `self`) refers to the same place in `self`.
 */
template<typename T, typename Owner>
inline void rebind_own_member(IEC_REFERENCE_TO<T>& ref,
                              const IEC_REFERENCE_TO<T>& src,
                              Owner* self, const Owner* other) noexcept {
    if (src.is_null()) return;
    const char* bound = reinterpret_cast<const char*>(&src.target());
    const char* from = reinterpret_cast<const char*>(other);
    if (bound < from || bound >= from + sizeof(Owner)) return;
    ref.bind(*reinterpret_cast<typename IEC_REFERENCE_TO<T>::target_type*>(
        reinterpret_cast<char*>(self) + (bound - from)));
}

/**
 * A function-block VAR_IN_OUT member: a non-owning reference to the caller's
 * variable, bound by every call that maps the parameter (IEC 61131-3 Ed. 3
 * 6.6.1.4, 6.6.3.4). The body reaches the variable as `(*X)`, so field,
 * subscript and bit access apply to the caller's object itself.
 *
 * Unbound until the first call that binds it (and again after `unbind()`);
 * reaching it unbound raises the NullReference fault, as an unbound
 * REFERENCE TO does.
 *
 * @tparam T The C++ type of the parameter (IECVar<T>, a STRUCT, an array,
 *           a function-block class, a raw alias, a pointer wrapper, ...)
 */
template<typename T>
class IEC_INOUT {
    T* ptr_ = nullptr;

public:
    using value_type = T;

    IEC_INOUT() noexcept = default;

    /** Refer to `target` until the next binding. */
    void bind(T& target) noexcept { ptr_ = &target; }

    /** Drop the binding (the target's lifetime ends with the call). */
    void unbind() noexcept { ptr_ = nullptr; }

    bool is_bound() const noexcept { return ptr_ != nullptr; }

    /** The bound variable; raises the NullReference fault when unbound. */
    T& operator*() const {
        if (ptr_ == nullptr) {
#if STRUCPP_HAS_EXCEPTIONS
            throw NullReferenceException("VAR_IN_OUT");
#else
            iec_runtime_fault(IecFault::NullReference, "VAR_IN_OUT");
#endif
        }
        return *ptr_;
    }
};

// =============================================================================
// REF() Function - Get Reference to Variable
// =============================================================================

/**
 * REF() operator - Get reference to an IECVar
 * Returns a REF_TO that can be assigned to a reference variable.
 *
 * Usage:
 *   IEC_INT myVar;
 *   REF_TO<INT_t> myRef = REF(myVar);
 */
template<typename T>
inline IEC_REF_TO<T> REF(IECVar<T>& var) noexcept {
    return IEC_REF_TO<T>(&var);
}

/**
 * REF() for references (reference to reference)
 * Allows creating a reference to a REF_TO variable.
 *
 * Usage:
 *   REF_TO<INT_t> ref1;
 *   REF_TO<REF_TO<INT_t>> ref2 = REF(ref1);
 */
template<typename T>
inline IEC_REF_TO<IEC_REF_TO<T>> REF(IEC_REF_TO<T>& ref) noexcept {
    return IEC_REF_TO<IEC_REF_TO<T>>(&ref);
}

/**
 * REF() for a pointer variable: REF_TO POINTER TO T.
 */
template<typename T>
inline IEC_REF_TO<IEC_Ptr<T>> REF(IEC_Ptr<T>& ptr) noexcept {
    return IEC_REF_TO<IEC_Ptr<T>>(&ptr);
}

/**
 * The address an ADR, REF or POINTER TO value holds, as an integer: an
 * address stored in a 64-bit TYPE alias or subrange, which C++ holds as a
 * plain integer, or a REF stored in any 64-bit integer.
 */
template<typename T>
inline std::uintptr_t address_bits(T* p) noexcept {
    return reinterpret_cast<std::uintptr_t>(p);
}
template<typename T>
inline std::uintptr_t address_bits(const IEC_REF_TO<T>& r) noexcept {
    return reinterpret_cast<std::uintptr_t>(r.get());
}
template<typename T>
inline std::uintptr_t address_bits(const IEC_Ptr<T>& p) noexcept {
    return p.to_addr();
}
/** An `__XWORD` variable already holds an address: its value is the address. */
template<typename T,
         typename std::enable_if<std::is_integral<T>::value, int>::type = 0>
inline std::uintptr_t address_bits(const IECVar<T>& v) noexcept {
    return static_cast<std::uintptr_t>(v.get());
}
/** An alias of `__XWORD` lowered to its raw integer storage. */
template<typename T,
         typename std::enable_if<std::is_integral<T>::value, int>::type = 0>
inline std::uintptr_t address_bits(T v) noexcept {
    return static_cast<std::uintptr_t>(v);
}

/**
 * `F(SEL(g, ADR(x), ADR(y)))` into a POINTER TO or REF_TO input: the
 * selected address converts to the input's type. The compiler checks that
 * every ADR into a REF_TO is of its type; a POINTER TO takes any address.
 */
struct selected_address_value {
    std::uintptr_t addr;
    template<typename T>
    operator IEC_Ptr<T>() const noexcept { return IEC_Ptr<T>(addr); }
    template<typename T>
    operator IEC_REF_TO<T>() const noexcept { return IEC_REF_TO<T>(addr); }
};
template<typename T>
inline selected_address_value selected_address(const T& x) noexcept {
    return selected_address_value{address_bits(x)};
}

/** `0 = r`, `NULL <> r`: a REF_TO compared with NULL on the right. */
template<typename T>
inline bool operator==(std::nullptr_t, const IEC_REF_TO<T>& r) noexcept { return r.is_null(); }
template<typename T>
inline bool operator!=(std::nullptr_t, const IEC_REF_TO<T>& r) noexcept { return !r.is_null(); }

/** `ADR(x) = r`, `ADR(d) <> rb`: an address on the left of a REF_TO it converts to. */
template<typename T, typename P,
         typename std::enable_if<std::is_pointer<P>::value &&
                                     std::is_convertible<P, typename IEC_REF_TO<T>::pointer_type>::value,
                                 int>::type = 0>
inline bool operator==(P p, const IEC_REF_TO<T>& r) noexcept { return r == IEC_REF_TO<T>(p); }
template<typename T, typename P,
         typename std::enable_if<std::is_pointer<P>::value &&
                                     std::is_convertible<P, typename IEC_REF_TO<T>::pointer_type>::value,
                                 int>::type = 0>
inline bool operator!=(P p, const IEC_REF_TO<T>& r) noexcept { return r != IEC_REF_TO<T>(p); }

namespace detail {
/**
 * Pointers A and B compare as addresses: one converts to the other (the same
 * target, or a function block and a base it extends).
 */
template<typename A, typename B>
struct addresses_compare
    : std::integral_constant<bool, std::is_convertible<A, B>::value ||
                                       std::is_convertible<B, A>::value> {};

/** The object a POINTER TO U holds the address of, as a REF_TO U points at it. */
template<typename U>
inline typename ref_target<U>::type* ptr_target(const IEC_Ptr<U>& p) noexcept {
    return static_cast<typename ref_target<U>::type*>(p.get_void());
}
}  // namespace detail

/** `rd = rb`, `rb <> rd`: REF_TOs of related targets (a block and its base). */
template<typename T, typename U,
         typename std::enable_if<!std::is_same<T, U>::value &&
                                     detail::addresses_compare<
                                         typename IEC_REF_TO<T>::pointer_type,
                                         typename IEC_REF_TO<U>::pointer_type>::value,
                                 int>::type = 0>
inline bool operator==(const IEC_REF_TO<T>& a, const IEC_REF_TO<U>& b) noexcept {
    return a.get() == b.get();
}
template<typename T, typename U,
         typename std::enable_if<!std::is_same<T, U>::value &&
                                     detail::addresses_compare<
                                         typename IEC_REF_TO<T>::pointer_type,
                                         typename IEC_REF_TO<U>::pointer_type>::value,
                                 int>::type = 0>
inline bool operator!=(const IEC_REF_TO<T>& a, const IEC_REF_TO<U>& b) noexcept {
    return !(a == b);
}

/**
 * `rd = ADR(f)`, `ADR(f) <> rd`: a derived block's REF_TO beside the address of
 * a base instance, which does not convert to the REF_TO; the REF_TO converts to it.
 */
template<typename T, typename P,
         typename std::enable_if<std::is_pointer<P>::value &&
                                     !std::is_convertible<P, typename IEC_REF_TO<T>::pointer_type>::value &&
                                     std::is_convertible<typename IEC_REF_TO<T>::pointer_type, P>::value,
                                 int>::type = 0>
inline bool operator==(const IEC_REF_TO<T>& r, P p) noexcept { return r.get() == p; }
template<typename T, typename P,
         typename std::enable_if<std::is_pointer<P>::value &&
                                     !std::is_convertible<P, typename IEC_REF_TO<T>::pointer_type>::value &&
                                     std::is_convertible<typename IEC_REF_TO<T>::pointer_type, P>::value,
                                 int>::type = 0>
inline bool operator!=(const IEC_REF_TO<T>& r, P p) noexcept { return r.get() != p; }
template<typename T, typename P,
         typename std::enable_if<std::is_pointer<P>::value &&
                                     !std::is_convertible<P, typename IEC_REF_TO<T>::pointer_type>::value &&
                                     std::is_convertible<typename IEC_REF_TO<T>::pointer_type, P>::value,
                                 int>::type = 0>
inline bool operator==(P p, const IEC_REF_TO<T>& r) noexcept { return r.get() == p; }
template<typename T, typename P,
         typename std::enable_if<std::is_pointer<P>::value &&
                                     !std::is_convertible<P, typename IEC_REF_TO<T>::pointer_type>::value &&
                                     std::is_convertible<typename IEC_REF_TO<T>::pointer_type, P>::value,
                                 int>::type = 0>
inline bool operator!=(P p, const IEC_REF_TO<T>& r) noexcept { return r.get() != p; }

/** `ri = pi`, `rb <> pd`, `pf = rd`: a REF_TO beside a POINTER TO of a related target. */
template<typename T, typename U,
         typename std::enable_if<detail::addresses_compare<
                                     typename IEC_REF_TO<T>::pointer_type,
                                     typename detail::ref_target<U>::type*>::value,
                                 int>::type = 0>
inline bool operator==(const IEC_REF_TO<T>& r, const IEC_Ptr<U>& p) noexcept {
    return r.get() == detail::ptr_target(p);
}
template<typename T, typename U,
         typename std::enable_if<detail::addresses_compare<
                                     typename IEC_REF_TO<T>::pointer_type,
                                     typename detail::ref_target<U>::type*>::value,
                                 int>::type = 0>
inline bool operator!=(const IEC_REF_TO<T>& r, const IEC_Ptr<U>& p) noexcept {
    return r.get() != detail::ptr_target(p);
}
template<typename T, typename U,
         typename std::enable_if<detail::addresses_compare<
                                     typename IEC_REF_TO<T>::pointer_type,
                                     typename detail::ref_target<U>::type*>::value,
                                 int>::type = 0>
inline bool operator==(const IEC_Ptr<U>& p, const IEC_REF_TO<T>& r) noexcept {
    return r.get() == detail::ptr_target(p);
}
template<typename T, typename U,
         typename std::enable_if<detail::addresses_compare<
                                     typename IEC_REF_TO<T>::pointer_type,
                                     typename detail::ref_target<U>::type*>::value,
                                 int>::type = 0>
inline bool operator!=(const IEC_Ptr<U>& p, const IEC_REF_TO<T>& r) noexcept {
    return r.get() != detail::ptr_target(p);
}

namespace detail {
/**
 * Targets A and B are one variable's storage held two ways: an IECVar<X>
 * and the raw X, as a subrange is held beside its base type.
 */
template<typename A, typename B>
struct raw_and_wrapped
    : std::integral_constant<bool, (std::is_arithmetic<B>::value &&
                                    std::is_same<A, IECVar<B>>::value) ||
                                       (std::is_arithmetic<A>::value &&
                                        std::is_same<B, IECVar<A>>::value)> {};

/** The address of a raw or wrapped target, as iec_var_at relates the two. */
template<typename A>
inline const void* storage_address(const A* p) noexcept {
    static_assert(!std::is_arithmetic<A>::value ||
                      (sizeof(IECVar<A>) == sizeof(A) && alignof(IECVar<A>) == alignof(A)),
                  "IECVar<T> must have the layout of T");
    return static_cast<const void*>(p);
}

/**
 * Targets A and B are classes of no common line (two interfaces, or an
 * interface and a block not deriving from it): one instance can still
 * implement both, so they compare by the instance, as IEC_ITF does.
 */
template<typename A, typename B>
struct unrelated_polymorphic
    : std::integral_constant<bool, std::is_polymorphic<A>::value &&
                                       std::is_polymorphic<B>::value &&
                                       !std::is_base_of<A, B>::value &&
                                       !std::is_base_of<B, A>::value> {};

/** The instance a polymorphic target is part of, or null. */
template<typename A>
inline const void* instance_address(const A* p) noexcept {
    return p == nullptr ? nullptr : dynamic_cast<const void*>(p);
}
}  // namespace detail

/** `rsr = ri`, `ri <> REF(s)`: a subrange's REF_TO beside one of its base type. */
template<typename T, typename U,
         typename std::enable_if<detail::raw_and_wrapped<
                                     typename IEC_REF_TO<T>::target_type,
                                     typename IEC_REF_TO<U>::target_type>::value,
                                 int>::type = 0>
inline bool operator==(const IEC_REF_TO<T>& a, const IEC_REF_TO<U>& b) noexcept {
    return detail::storage_address(a.get()) == detail::storage_address(b.get());
}
template<typename T, typename U,
         typename std::enable_if<detail::raw_and_wrapped<
                                     typename IEC_REF_TO<T>::target_type,
                                     typename IEC_REF_TO<U>::target_type>::value,
                                 int>::type = 0>
inline bool operator!=(const IEC_REF_TO<T>& a, const IEC_REF_TO<U>& b) noexcept {
    return !(a == b);
}

/** `rsr = pi`, `pi <> rsr`: a subrange's REF_TO beside a POINTER TO its base, or the reverse. */
template<typename T, typename U,
         typename std::enable_if<detail::raw_and_wrapped<
                                     typename IEC_REF_TO<T>::target_type,
                                     typename detail::ref_target<U>::type>::value,
                                 int>::type = 0>
inline bool operator==(const IEC_REF_TO<T>& r, const IEC_Ptr<U>& p) noexcept {
    return detail::storage_address(r.get()) == detail::storage_address(detail::ptr_target(p));
}
template<typename T, typename U,
         typename std::enable_if<detail::raw_and_wrapped<
                                     typename IEC_REF_TO<T>::target_type,
                                     typename detail::ref_target<U>::type>::value,
                                 int>::type = 0>
inline bool operator!=(const IEC_REF_TO<T>& r, const IEC_Ptr<U>& p) noexcept {
    return !(r == p);
}
template<typename T, typename U,
         typename std::enable_if<detail::raw_and_wrapped<
                                     typename IEC_REF_TO<T>::target_type,
                                     typename detail::ref_target<U>::type>::value,
                                 int>::type = 0>
inline bool operator==(const IEC_Ptr<U>& p, const IEC_REF_TO<T>& r) noexcept {
    return r == p;
}
template<typename T, typename U,
         typename std::enable_if<detail::raw_and_wrapped<
                                     typename IEC_REF_TO<T>::target_type,
                                     typename detail::ref_target<U>::type>::value,
                                 int>::type = 0>
inline bool operator!=(const IEC_Ptr<U>& p, const IEC_REF_TO<T>& r) noexcept {
    return !(r == p);
}

/** `rsr = ADR(i)`, `ADR(s) <> ri`: a REF_TO beside the address of the other storage. */
template<typename T, typename P,
         typename std::enable_if<std::is_pointer<P>::value &&
                                     detail::raw_and_wrapped<
                                         typename IEC_REF_TO<T>::target_type,
                                         typename std::remove_cv<
                                             typename std::remove_pointer<P>::type>::type>::value,
                                 int>::type = 0>
inline bool operator==(const IEC_REF_TO<T>& r, P p) noexcept {
    return detail::storage_address(r.get()) == detail::storage_address(p);
}
template<typename T, typename P,
         typename std::enable_if<std::is_pointer<P>::value &&
                                     detail::raw_and_wrapped<
                                         typename IEC_REF_TO<T>::target_type,
                                         typename std::remove_cv<
                                             typename std::remove_pointer<P>::type>::type>::value,
                                 int>::type = 0>
inline bool operator!=(const IEC_REF_TO<T>& r, P p) noexcept {
    return !(r == p);
}
template<typename T, typename P,
         typename std::enable_if<std::is_pointer<P>::value &&
                                     detail::raw_and_wrapped<
                                         typename IEC_REF_TO<T>::target_type,
                                         typename std::remove_cv<
                                             typename std::remove_pointer<P>::type>::type>::value,
                                 int>::type = 0>
inline bool operator==(P p, const IEC_REF_TO<T>& r) noexcept {
    return r == p;
}
template<typename T, typename P,
         typename std::enable_if<std::is_pointer<P>::value &&
                                     detail::raw_and_wrapped<
                                         typename IEC_REF_TO<T>::target_type,
                                         typename std::remove_cv<
                                             typename std::remove_pointer<P>::type>::type>::value,
                                 int>::type = 0>
inline bool operator!=(P p, const IEC_REF_TO<T>& r) noexcept {
    return !(r == p);
}

/** `ritf = ritf2`: REF_TOs of two interfaces compare the instance they refer to. */
template<typename T, typename U,
         typename std::enable_if<detail::unrelated_polymorphic<
                                     typename IEC_REF_TO<T>::target_type,
                                     typename IEC_REF_TO<U>::target_type>::value,
                                 int>::type = 0>
inline bool operator==(const IEC_REF_TO<T>& a, const IEC_REF_TO<U>& b) noexcept {
    return detail::instance_address(a.get()) == detail::instance_address(b.get());
}
template<typename T, typename U,
         typename std::enable_if<detail::unrelated_polymorphic<
                                     typename IEC_REF_TO<T>::target_type,
                                     typename IEC_REF_TO<U>::target_type>::value,
                                 int>::type = 0>
inline bool operator!=(const IEC_REF_TO<T>& a, const IEC_REF_TO<U>& b) noexcept {
    return !(a == b);
}

namespace detail {
/** The address a MEMCPY argument holds: a pointer's, or an integer's value. */
template<typename T>
inline auto mem_address(const T& x, int) noexcept -> decltype(address_bits(x)) {
    return address_bits(x);
}
template<typename T>
inline std::uintptr_t mem_address(const T& x, long) noexcept {
    return static_cast<std::uintptr_t>(x);
}
}  // namespace detail

/**
 * MEMCPY(dest, src, n) with a POINTER TO, REF_TO or address argument (`q`,
 * `ADR(x)`): each is taken as the address it holds. Two ULINTs take the
 * overload in iec_std_lib.hpp.
 */
template<typename D, typename S,
         typename std::enable_if<!(std::is_same<D, IEC_ULINT>::value &&
                                   std::is_same<S, IEC_ULINT>::value), int>::type = 0>
inline IEC_ULINT MEMCPY(const D& dest, const S& src, std::size_t n) {
    const std::uintptr_t d = detail::mem_address(dest, 0);
    std::memcpy(reinterpret_cast<void*>(d),
                reinterpret_cast<const void*>(detail::mem_address(src, 0)), n);
    return IEC_ULINT(static_cast<ULINT_t>(d));
}

/**
 * REF() of a variable held as its raw number (a subrange's): points at the
 * variable itself, through IEC_RAW.
 */
template<typename T, typename std::enable_if<std::is_arithmetic<T>::value, int>::type = 0>
inline IEC_REF_TO<IEC_RAW<T>> REF(T& var) noexcept {
    return IEC_REF_TO<IEC_RAW<T>>(&var);
}

/**
 * REF() of a STRUCT or function block variable, which holds the value itself.
 */
template<typename T, typename std::enable_if<detail::stored_directly<T>::value, int>::type = 0>
inline IEC_REF_TO<T> REF(T& var) noexcept {
    return IEC_REF_TO<T>(&var);
}

/**
 * REF() of a STRING or WSTRING variable, which is an IECStringVar /
 * IECWStringVar rather than an IECVar.
 */
template<size_t N>
inline IEC_REF_TO<IECString<N>> REF(IECStringVar<N>& var) noexcept {
    return IEC_REF_TO<IECString<N>>(&var);
}

template<size_t N>
inline IEC_REF_TO<IECWString<N>> REF(IECWStringVar<N>& var) noexcept {
    return IEC_REF_TO<IECWString<N>>(&var);
}

/**
 * REF() of a variable of a named STRING / WSTRING type (`TYPE T : STRING(10)`),
 * which is declared as the string itself: the IECStringVar it is (iec_var_at,
 * layout-checked).
 */
template<size_t N>
inline IEC_REF_TO<IECString<N>> REF(IECString<N>& var) noexcept {
    return IEC_REF_TO<IECString<N>>(&iec_var_at(var));
}

template<size_t N>
inline IEC_REF_TO<IECWString<N>> REF(IECWString<N>& var) noexcept {
    return IEC_REF_TO<IECWString<N>>(&iec_var_at(var));
}

/**
 * REF() of an enumeration variable, which is an IEC_ENUM_Var.
 */
template<typename E>
inline IEC_REF_TO<E> REF(IEC_ENUM_Var<E>& var) noexcept {
    return IEC_REF_TO<E>(&var);
}

// Note: REF() for array elements and struct fields works automatically
// because they return IECVar<T>& from operator[] and member access.

// =============================================================================
// Type Aliases
// =============================================================================

/**
 * Convenience alias for REF_TO types
 * Usage: REF_TO<INT_t> myRef;
 */
template<typename T>
using REF_TO = IEC_REF_TO<T>;

/**
 * Convenience alias for REFERENCE_TO types
 * Usage: REFERENCE_TO<INT_t> myRef{target};
 */
template<typename T>
using REFERENCE_TO = IEC_REFERENCE_TO<T>;

/*
 * Example usage (generated code for REF_TO):
 *
 * ST Source:
 *   VAR
 *       V1, V2 : INT;
 *       rV : REF_TO INT;
 *   END_VAR
 *
 *   rV := REF(V2);
 *   rV^ := 12;
 *   V1 := rV^;
 *
 *   IF rV <> NULL THEN
 *       rV^ := 42;
 *   END_IF;
 *
 * Generated C++:
 *   IEC_INT V1, V2;
 *   REF_TO<INT_t> rV;
 *
 *   rV = REF(V2);
 *   rV.deref().set(12);
 *   V1 = rV.deref().get();
 *
 *   if (rV != IEC_NULL) {
 *       rV.deref().set(42);
 *   }
 */

/*
 * Example usage (generated code for REFERENCE_TO):
 *
 * ST Source:
 *   VAR
 *       target : INT := 10;
 *       ref : REFERENCE_TO INT := target;
 *   END_VAR
 *
 *   ref := 42;       // Implicit write
 *   x := ref;        // Implicit read
 *   ref REF= other;  // Rebind
 *
 * Generated C++:
 *   IEC_INT target{10};
 *   REFERENCE_TO<INT_t> ref{target};
 *
 *   ref.set(42);
 *   x = ref.get();
 *   ref.bind(other);
 */

/*
 * Example usage (reference to array element):
 *
 * ST Source:
 *   VAR
 *       arr : ARRAY[1..10] OF INT;
 *       elem_ref : REF_TO INT;
 *   END_VAR
 *
 *   elem_ref := REF(arr[5]);
 *   elem_ref^ := 100;
 *
 * Generated C++:
 *   Array1D<INT_t, 1, 10> arr;
 *   REF_TO<INT_t> elem_ref;
 *
 *   elem_ref = REF(arr[5]);  // arr[5] returns IECVar<INT_t>&
 *   elem_ref.deref().set(100);
 */

// =============================================================================
// Interface Variable (IEC 61131-3 Ed. 3 interface-typed variables)
// =============================================================================

/**
 * A variable of interface type: a non-owning, nullable reference to an
 * instance of a function block that implements interface I. NULL by default.
 *
 * Assignment takes an implementing instance (any class derived from I),
 * another interface variable of I or of an interface extending I, or NULL.
 * A call through a NULL interface raises the null-reference fault, as a
 * NULL REF_TO dereference does. Equality compares the referenced instance.
 *
 * @tparam I The interface class (abstract, generated from INTERFACE)
 */
template<typename I>
class IEC_ITF {
    I* ptr_;

    template<typename U>
    using if_derived = typename std::enable_if<std::is_base_of<I, U>::value, int>::type;

public:
    using interface_type = I;

    IEC_ITF() noexcept : ptr_(nullptr) {}
    IEC_ITF(std::nullptr_t) noexcept : ptr_(nullptr) {}
    IEC_ITF(const IEC_ITF&) = default;
    IEC_ITF& operator=(const IEC_ITF&) = default;

    /** Refer to an implementing instance (`itf := fb`). */
    template<typename U, if_derived<U> = 0>
    IEC_ITF(U& obj) noexcept : ptr_(&obj) {}

    /** Take the instance of a variable of an extending interface. */
    template<typename J, if_derived<J> = 0>
    IEC_ITF(const IEC_ITF<J>& other) noexcept : ptr_(other.get()) {}

    IEC_ITF& operator=(std::nullptr_t) noexcept {
        ptr_ = nullptr;
        return *this;
    }

    template<typename U, if_derived<U> = 0>
    IEC_ITF& operator=(U& obj) noexcept {
        ptr_ = &obj;
        return *this;
    }

    template<typename J, if_derived<J> = 0>
    IEC_ITF& operator=(const IEC_ITF<J>& other) noexcept {
        ptr_ = other.get();
        return *this;
    }

    I* get() const noexcept { return ptr_; }
    bool is_null() const noexcept { return ptr_ == nullptr; }

    /** The referenced instance; raises the null-reference fault when NULL. */
    I& deref() const {
        if (ptr_ == nullptr) {
#if STRUCPP_HAS_EXCEPTIONS
            throw NullReferenceException("call through a NULL interface");
#else
            iec_runtime_fault(IecFault::NullReference, "call through a NULL interface");
#endif
        }
        return *ptr_;
    }

    /** Pass to a VAR_IN_OUT or interface return of type I. */
    operator I&() const { return deref(); }

    bool operator==(std::nullptr_t) const noexcept { return ptr_ == nullptr; }
    bool operator!=(std::nullptr_t) const noexcept { return ptr_ != nullptr; }
};

namespace detail {
/** Address of the whole instance behind an interface pointer, for equality. */
template<typename I>
inline const void* itf_identity(const I* p) noexcept {
    return dynamic_cast<const void*>(p);
}
}  // namespace detail

/** Equal when both refer to the same instance (or both are NULL). */
template<typename I, typename J>
inline bool operator==(const IEC_ITF<I>& a, const IEC_ITF<J>& b) noexcept {
    return detail::itf_identity(a.get()) == detail::itf_identity(b.get());
}

template<typename I, typename J>
inline bool operator!=(const IEC_ITF<I>& a, const IEC_ITF<J>& b) noexcept {
    return !(a == b);
}

/** `itf = fb`: TRUE when the interface refers to that implementing instance. */
template<typename I, typename U,
         typename std::enable_if<std::is_base_of<I, U>::value, int>::type = 0>
inline bool operator==(const IEC_ITF<I>& a, const U& obj) noexcept {
    return detail::itf_identity(a.get()) == dynamic_cast<const void*>(&obj);
}
template<typename I, typename U,
         typename std::enable_if<std::is_base_of<I, U>::value, int>::type = 0>
inline bool operator==(const U& obj, const IEC_ITF<I>& a) noexcept { return a == obj; }
template<typename I, typename U,
         typename std::enable_if<std::is_base_of<I, U>::value, int>::type = 0>
inline bool operator!=(const IEC_ITF<I>& a, const U& obj) noexcept { return !(a == obj); }
template<typename I, typename U,
         typename std::enable_if<std::is_base_of<I, U>::value, int>::type = 0>
inline bool operator!=(const U& obj, const IEC_ITF<I>& a) noexcept { return !(a == obj); }

template<typename I>
inline bool operator==(std::nullptr_t, const IEC_ITF<I>& b) noexcept { return b.is_null(); }
template<typename I>
inline bool operator!=(std::nullptr_t, const IEC_ITF<I>& b) noexcept { return !b.is_null(); }

/**
 * The instance a method is called on: an interface variable is dereferenced
 * (NULL raises the fault), anything else (a VAR_IN_OUT `I&`) passes through.
 */
/**
 * The variable a dereferenced pointer designates (`REF(p^)`, `r REF= p^`):
 * a value a pointer reaches is the storage of its variable wrapper (IECVar,
 * an enumeration or string variable), which holds nothing else; a class is
 * reached as itself.
 */
template<typename T,
         typename std::enable_if<!detail::stored_directly<T>::value, int>::type = 0>
inline typename detail::value_target<T>::type& iec_pointee_var(T& raw) noexcept {
    return *reinterpret_cast<typename detail::value_target<T>::type*>(&raw);
}
template<typename T,
         typename std::enable_if<detail::stored_directly<T>::value, int>::type = 0>
inline T& iec_pointee_var(T& obj) noexcept { return obj; }

/** A VAR_IN_OUT of interface type given that interface's variable: bound to it. */
template<typename Itf>
inline Itf& itf_inout(Itf& itf) noexcept { return itf; }

/**
 * Given an instance or another interface's variable: a temporary interface
 * variable referring to it, alive until the end of the full-expression.
 */
template<typename Itf, typename U,
         typename std::enable_if<!std::is_same<typename std::decay<U>::type, Itf>::value, int>::type = 0>
inline Itf& itf_inout(U& obj, Itf&& held = Itf{}) noexcept {
    held = obj;
    return held;
}

/** An FB's interface in-out given that interface's variable: bound to it. */
template<typename Itf>
inline Itf& itf_bind_target(Itf& itf, Itf&) noexcept { return itf; }

/** Given an instance or another interface's variable: `held`, referring to it. */
template<typename Itf, typename U,
         typename std::enable_if<!std::is_same<typename std::decay<U>::type, Itf>::value, int>::type = 0>
inline Itf& itf_bind_target(U& obj, Itf& held) noexcept {
    held = obj;
    return held;
}

/**
 * Marker base of an interface that EXTENDS __SYSTEM.IQueryInterface
 * (TwinCAT). The query operators cast from the source interface itself.
 */
class IQueryInterface {
public:
    virtual ~IQueryInterface() = default;
};

/**
 * `__QUERYINTERFACE(itfSource, itfDest)`: bind `itfDest` to the instance
 * behind `itfSource` when it implements the destination interface, else NULL
 * and FALSE.
 */
template<typename I, typename J>
inline bool query_interface(const IEC_ITF<I>& source,
                            IEC_ITF<J>& dest) noexcept {
    I* src = source.get();
    // A cross cast from the source itself: a source without the marker works too
    J* target = src == nullptr ? nullptr : dynamic_cast<J*>(src);
    if (target == nullptr) {
        dest = nullptr;
        return false;
    }
    dest = *target;
    return true;
}

namespace detail {
/** The instance's address as `P`, or nullptr for a NULL source. */
template<typename P, typename I>
inline P query_instance_address(const IEC_ITF<I>& source) noexcept {
    I* src = source.get();
    return src == nullptr ? nullptr : static_cast<P>(dynamic_cast<void*>(src));
}
/** The instance as an FB `T` it is or derives from, else its address. */
template<typename T, typename I>
inline T* query_function_block(const IEC_ITF<I>& source) noexcept {
    I* src = source.get();
    if (src == nullptr) return nullptr;
    if (T* typed = dynamic_cast<T*>(src)) return typed;
    return static_cast<T*>(dynamic_cast<void*>(src));
}
}  // namespace detail

/**
 * `__QUERYPOINTER(itfSource, pDest)` with a function block pointee: bind
 * `pDest` to the instance and return TRUE; a NULL source sets NULL, FALSE.
 */
template<typename I, typename T>
inline bool query_pointer(const IEC_ITF<I>& source,
                          IEC_REF_TO<T>& dest) noexcept {
    T* target = detail::query_function_block<T>(source);
    dest = target;
    return target != nullptr;
}

template<typename I, typename T>
inline bool query_pointer(const IEC_ITF<I>& source,
                          IEC_Ptr<T>& dest) noexcept {
    T* target = detail::query_function_block<T>(source);
    dest = target;
    return target != nullptr;
}

/**
 * `__QUERYPOINTER` with any other pointee (an interface, an elementary type,
 * an ARRAY): like TwinCAT, bind `pDest` to the instance's address.
 */
template<typename I, typename T>
inline bool query_pointer_address(const IEC_ITF<I>& source,
                                  IEC_REF_TO<T>& dest) noexcept {
    using pointer = typename IEC_REF_TO<T>::pointer_type;
    pointer target = detail::query_instance_address<pointer>(source);
    dest = target;
    return target != nullptr;
}

template<typename I, typename T>
inline bool query_pointer_address(const IEC_ITF<I>& source,
                                  IEC_Ptr<T>& dest) noexcept {
    T* target = detail::query_instance_address<T*>(source);
    dest = target;
    return target != nullptr;
}

template<typename I>
inline I& itf_ref(IEC_ITF<I>& p) { return p.deref(); }
template<typename I>
inline I& itf_ref(const IEC_ITF<I>& p) { return p.deref(); }
template<typename T>
inline T& itf_ref(T& obj) noexcept { return obj; }

/**
 * The binding a REFERENCE TO input receives at a call: a reference to the
 * argument variable, or the argument's own binding when it is a reference.
 */
template<typename T>
inline IEC_REFERENCE_TO<T> ref_bind(IECVar<T>& var) noexcept {
    return IEC_REFERENCE_TO<T>(var);
}
template<typename T>
inline IEC_REFERENCE_TO<T> ref_bind(const IEC_REFERENCE_TO<T>& ref) noexcept {
    return ref;
}
namespace detail {
/** T is bound by a REFERENCE TO as itself: a STRUCT, ARRAY, FB, POINTER TO or REF_TO variable. */
template<typename T> struct binds_itself
    : std::is_same<typename ref_target<T>::type, T> {};
template<typename U> struct binds_itself<IEC_REFERENCE_TO<U>> : std::false_type {};
}  // namespace detail
template<typename T,
         typename std::enable_if<detail::binds_itself<T>::value, int>::type = 0>
inline IEC_REFERENCE_TO<T> ref_bind(T& var) noexcept {
    return IEC_REFERENCE_TO<T>(var);
}
/** A variable held as its raw number (a subrange's) binds as itself, through IEC_RAW. */
template<typename T,
         typename std::enable_if<std::is_arithmetic<T>::value, int>::type = 0>
inline IEC_REFERENCE_TO<IEC_RAW<T>> ref_bind(T& var) noexcept {
    return IEC_REFERENCE_TO<IEC_RAW<T>>(var);
}
template<typename E>
inline IEC_REFERENCE_TO<E> ref_bind(IEC_ENUM_Var<E>& var) noexcept {
    return IEC_REFERENCE_TO<E>(var);
}
template<size_t N>
inline IEC_REFERENCE_TO<IECString<N>> ref_bind(IECStringVar<N>& var) noexcept {
    return IEC_REFERENCE_TO<IECString<N>>(var);
}
template<size_t N>
inline IEC_REFERENCE_TO<IECWString<N>> ref_bind(IECWStringVar<N>& var) noexcept {
    return IEC_REFERENCE_TO<IECWString<N>>(var);
}

/**
 * The binding a REFERENCE TO receives for a part of what `r` is bound to
 * (`g.r.a`, `ls.r.arr[i]`): `f` gives that part from a pointer to the
 * target. Under STRUCPP_THREADED it keeps the lock of the shared global
 * `r`'s target lives in (bind_shared), as `r` does.
 */
template<typename R, typename F>
inline auto iec_ref_member(const R& r, const char* name, iec_site site, F&& f)
    -> decltype(ref_bind(f(static_cast<typename R::target_type*>(nullptr)))) {
    auto& target = const_cast<typename R::target_type&>(iec_ref(r, name, site));
    auto out = ref_bind(f(&target));
#ifdef STRUCPP_THREADED
    if (r.shared_lock() != nullptr) out.bind_shared(out.target(), *r.shared_lock());
#endif
    return out;
}

}  // namespace strucpp
