// SPDX-License-Identifier: GPL-3.0-only WITH STruCpp-runtime-exception
// Copyright (c) 2025 Autonomy®
// This file is part of the STruC++ Runtime Library and is covered by the
// STruC++ Runtime Library Exception. See COPYING.RUNTIME for details.
/**
 * STruC++ Runtime - IEC Array Types
 *
 * This header provides IEC 61131-3 array types as C++ templates.
 * Arrays use 1-based indexing (IEC convention) and support element-level forcing.
 * Unlike MatIEC, individual array elements can be forced for debugging.
 */

#pragma once

#include <array>
#include <cstdint>
#include <initializer_list>
#include <type_traits>
#include "iec_fault.hpp"
#if STRUCPP_HAS_EXCEPTIONS
#include <stdexcept>
#endif
#include "iec_var.hpp"
#include "iec_pointer.hpp"

namespace strucpp {

/**
 * One value for every element of an array (`iec_fill(v)` as the only item of
 * an initializer list): an ARRAY of a type with a default starts with each
 * element at that default, however many elements it has.
 */
template<typename V>
struct iec_fill_value {
    V value;
};

template<typename V>
constexpr iec_fill_value<V> iec_fill(V value) noexcept {
    return iec_fill_value<V>{value};
}

/**
 * The first values of an array and the one every later element takes
 * (`iec_head_value<E, N>{fill, {{e0, e1}}}` as the only item of an
 * initializer list): a partial initializer of an ARRAY of a type with a
 * default. Codegen converts each value to the element type `E`.
 */
template<typename E, size_t N>
struct iec_head_value {
    E fill;
    std::array<E, N> head;
};

namespace detail {
/** `{iec_head_value{fill, head}}`: the given values, then `fill` for every other element. */
template<typename Data, typename E, size_t N>
inline void iec_array_init(Data& data, size_t size, std::initializer_list<iec_head_value<E, N>> init) noexcept {
    if (init.size() == 0) return;
    const auto& h = *init.begin();
    for (size_t i = 0; i < size; ++i) data[i] = i < N ? h.head[i] : h.fill;
}
/** Copy an initializer list into `data` (of `size` elements), dropping any overflow. */
template<typename Data, typename U>
inline void iec_array_init(Data& data, size_t size, std::initializer_list<U> init) noexcept {
    size_t i = 0;
    for (const auto& val : init) {
        if (i >= size) break;
        data[i] = val;
        ++i;
    }
}
/** `{iec_fill(v)}`: every element is `v`. */
template<typename Data, typename V>
inline void iec_array_init(Data& data, size_t size, std::initializer_list<iec_fill_value<V>> init) noexcept {
    if (init.size() == 0) return;
    for (size_t i = 0; i < size; ++i) data[i] = init.begin()->value;
}
}  // namespace detail

// Array bounds specification
template<int64_t Lower, int64_t Upper>
struct ArrayBounds {
    static constexpr int64_t lower = Lower;
    static constexpr int64_t upper = Upper;
    static constexpr size_t size = static_cast<size_t>(Upper - Lower + 1);
    
    static constexpr bool in_bounds(int64_t index) noexcept {
        return index >= Lower && index <= Upper;
    }
};

// Single-dimensional array
// T is stored directly — caller controls wrapping (IECVar<INT_t> for elementary,
// bare StructName for composites whose fields already contain IECVar leaves).
template<typename T, typename Bounds>
class IEC_ARRAY_1D {
public:
    using element_type = T;
    using bounds_type = Bounds;
    using var_type = T;
    static constexpr size_t size = Bounds::size;

private:
    std::array<T, size> data_;
    
    // Convert IEC 1-based index to 0-based internal index
    static constexpr size_t to_internal_index(int64_t index) noexcept {
        return static_cast<size_t>(index - Bounds::lower);
    }
    
public:
    // Default constructor - initializes all elements to default
    IEC_ARRAY_1D() noexcept : data_{} {}

    // The same bounds with another element type (ARRAY OF STRING(3) from
    // ARRAY OF STRING): converted element by element.
    template<typename U, typename = typename std::enable_if<
        !std::is_same<U, T>::value &&
        std::is_assignable<T&, const U&>::value>::type>
    IEC_ARRAY_1D(const IEC_ARRAY_1D<U, Bounds>& other) noexcept : data_{} {
        for (size_t i = 0; i < size; ++i) data_[i] = other.data()[i];
    }

    template<typename U, typename = typename std::enable_if<
        !std::is_same<U, T>::value &&
        std::is_assignable<T&, const U&>::value>::type>
    IEC_ARRAY_1D& operator=(const IEC_ARRAY_1D<U, Bounds>& other) noexcept {
        for (size_t i = 0; i < size; ++i) data_[i] = other.data()[i];
        return *this;
    }
    
    // Initializer list constructor
    template<typename U>
    IEC_ARRAY_1D(std::initializer_list<U> init) noexcept : data_{} {
        detail::iec_array_init(data_, size, init);
    }

    // Element-typed initializer list, for an array whose element is itself a
    // composite: `ARRAY[0..1] OF Row := [[1,2,3],[4,5,6]]`, and the nested
    // Array1D chain a 4+-dimensional array lowers to. The template above can't
    // serve these — `U` has nothing to deduce from a braced element — while
    // this overload lets each element convert through its own constructor.
    //
    // Not ambiguous with the template for a scalar list: `{1, 2, 3}` deduces
    // `U = int` exactly, whereas this overload would need a user-defined
    // conversion per element, so the template wins.
    IEC_ARRAY_1D(std::initializer_list<T> init) noexcept : data_{} {
        detail::iec_array_init(data_, size, init);
    }
    
    // Element access (1-based IEC indexing) - no bounds checking.
    // constexpr so &arr[i] is a constant expression — required by AVR
    // PROGMEM placement of the generated debug-pointer table.
    // generated_debug.cpp emits entries like
    //   { (void*)&g_config.foo.MY_ARRAY[i], TAG_DINT, 0 }
    // which would otherwise need dynamic initialization and avr-gcc
    // rejects `dynamic initialization put into program memory area`.
    constexpr var_type& operator[](int64_t index) noexcept {
        return data_[to_internal_index(index)];
    }

    constexpr const var_type& operator[](int64_t index) const noexcept {
        return data_[to_internal_index(index)];
    }
    
    // Bounds-checked access - throws std::out_of_range on invalid index
    var_type& at(int64_t index) {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (!Bounds::in_bounds(index)) {
#if STRUCPP_HAS_EXCEPTIONS
            throw std::out_of_range("Array index out of bounds");
#else
            detail::bounds_fault();
#endif
        }
#endif
        return data_[to_internal_index(index)];
    }
    
    const var_type& at(int64_t index) const {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (!Bounds::in_bounds(index)) {
#if STRUCPP_HAS_EXCEPTIONS
            throw std::out_of_range("Array index out of bounds");
#else
            detail::bounds_fault();
#endif
        }
#endif
        return data_[to_internal_index(index)];
    }
    
    // Iterators for range-based for loops
    auto begin() noexcept { return data_.begin(); }
    auto end() noexcept { return data_.end(); }
    auto begin() const noexcept { return data_.begin(); }
    auto end() const noexcept { return data_.end(); }
    auto cbegin() const noexcept { return data_.cbegin(); }
    auto cend() const noexcept { return data_.cend(); }
    
    // Size information
    static constexpr size_t length() noexcept { return size; }
    static constexpr int rank = 1;
    static constexpr int64_t lower_bound(int = 1) noexcept { return Bounds::lower; }
    static constexpr int64_t upper_bound(int = 1) noexcept { return Bounds::upper; }
    
    // Raw data access (for interop)
    var_type* data() noexcept { return data_.data(); }
    const var_type* data() const noexcept { return data_.data(); }
};

// Multi-dimensional array (2D)
template<typename T, typename Bounds1, typename Bounds2>
class IEC_ARRAY_2D {
public:
    using element_type = T;
    using var_type = T;
    static constexpr size_t rows = Bounds1::size;
    static constexpr size_t cols = Bounds2::size;
    static constexpr size_t total_size = rows * cols;

private:
    std::array<T, total_size> data_;
    
    // Convert 2D IEC indices to linear internal index
    static constexpr size_t to_linear_index(int64_t i, int64_t j) noexcept {
        return static_cast<size_t>((i - Bounds1::lower) * cols + (j - Bounds2::lower));
    }
    
public:
    IEC_ARRAY_2D() noexcept : data_{} {}

    // The same bounds with another element type (ARRAY OF STRING(3) from
    // ARRAY OF STRING): converted element by element.
    template<typename U, typename = typename std::enable_if<
        !std::is_same<U, T>::value &&
        std::is_assignable<T&, const U&>::value>::type>
    IEC_ARRAY_2D(const IEC_ARRAY_2D<U, Bounds1, Bounds2>& other) noexcept : data_{} {
        for (size_t i = 0; i < total_size; ++i) data_[i] = other.data()[i];
    }

    template<typename U, typename = typename std::enable_if<
        !std::is_same<U, T>::value &&
        std::is_assignable<T&, const U&>::value>::type>
    IEC_ARRAY_2D& operator=(const IEC_ARRAY_2D<U, Bounds1, Bounds2>& other) noexcept {
        for (size_t i = 0; i < total_size; ++i) data_[i] = other.data()[i];
        return *this;
    }

    // Flat (row-major) initializer-list constructor — mirrors IEC_ARRAY_1D.
    // ST aggregate inits for a 2D array (e.g. `ARRAY[1..20,0..1] OF REAL := [..]`)
    // codegen to a flat brace list; fill row-major, ignoring any overflow.
    template<typename U>
    IEC_ARRAY_2D(std::initializer_list<U> init) noexcept : data_{} {
        detail::iec_array_init(data_, total_size, init);
    }

    // Row-nested initializer list — IEC 61131-3 Annex B.1.4.3 allows an
    // `array_initialization` as an element, which is the natural way to write a
    // 2D initializer: `ARRAY[0..1,0..2] OF INT := [[1,2,3],[4,5,6]]`.
    //
    // Each inner list fills one row from its own lower bound, so a short row
    // leaves the rest of that row at its default instead of shifting the next
    // row up — which is the difference from writing the same values flat.
    template<typename U>
    IEC_ARRAY_2D(std::initializer_list<std::initializer_list<U>> init) noexcept : data_{} {
        size_t row = 0;
        for (const auto& rowInit : init) {
            if (row >= rows) break;
            size_t col = 0;
            for (const auto& val : rowInit) {
                if (col >= cols) break;
                data_[row * cols + col] = val;
                ++col;
            }
            ++row;
        }
    }

    // Element access (1-based IEC indexing) - no bounds checking.
    // constexpr so &arr(i, j) is a constant expression — see the
    // matching note on IEC_ARRAY_1D::operator[] above.
    constexpr var_type& operator()(int64_t i, int64_t j) noexcept {
        return data_[to_linear_index(i, j)];
    }

    constexpr const var_type& operator()(int64_t i, int64_t j) const noexcept {
        return data_[to_linear_index(i, j)];
    }
    
    // Bounds-checked access - throws std::out_of_range on invalid index
    var_type& at(int64_t i, int64_t j) {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (!Bounds1::in_bounds(i) || !Bounds2::in_bounds(j)) {
#if STRUCPP_HAS_EXCEPTIONS
            throw std::out_of_range("Array index out of bounds");
#else
            detail::bounds_fault();
#endif
        }
#endif
        return data_[to_linear_index(i, j)];
    }
    
    const var_type& at(int64_t i, int64_t j) const {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (!Bounds1::in_bounds(i) || !Bounds2::in_bounds(j)) {
#if STRUCPP_HAS_EXCEPTIONS
            throw std::out_of_range("Array index out of bounds");
#else
            detail::bounds_fault();
#endif
        }
#endif
        return data_[to_linear_index(i, j)];
    }
    
    // Size information
    static constexpr size_t dim1_size() noexcept { return rows; }
    static constexpr size_t dim2_size() noexcept { return cols; }
    static constexpr int64_t dim1_lower() noexcept { return Bounds1::lower; }
    static constexpr int64_t dim1_upper() noexcept { return Bounds1::upper; }
    static constexpr int64_t dim2_lower() noexcept { return Bounds2::lower; }
    static constexpr int64_t dim2_upper() noexcept { return Bounds2::upper; }
    // LOWER_BOUND / UPPER_BOUND (arr, dim), as the ARRAY[*] views answer them.
    static constexpr int rank = 2;
    static constexpr int64_t lower_bound(int dim) noexcept {
        return dim == 1 ? Bounds1::lower : Bounds2::lower;
    }
    static constexpr int64_t upper_bound(int dim) noexcept {
        return dim == 1 ? Bounds1::upper : Bounds2::upper;
    }
    
    // Raw data access
    var_type* data() noexcept { return data_.data(); }
    const var_type* data() const noexcept { return data_.data(); }
    
    // Iterators (linear traversal)
    auto begin() noexcept { return data_.begin(); }
    auto end() noexcept { return data_.end(); }
    auto begin() const noexcept { return data_.begin(); }
    auto end() const noexcept { return data_.end(); }
};

// Multi-dimensional array (3D)
template<typename T, typename Bounds1, typename Bounds2, typename Bounds3>
class IEC_ARRAY_3D {
public:
    using element_type = T;
    using var_type = T;
    static constexpr size_t dim1 = Bounds1::size;
    static constexpr size_t dim2 = Bounds2::size;
    static constexpr size_t dim3 = Bounds3::size;
    static constexpr size_t total_size = dim1 * dim2 * dim3;

private:
    std::array<T, total_size> data_;
    
    static constexpr size_t to_linear_index(int64_t i, int64_t j, int64_t k) noexcept {
        return static_cast<size_t>(
            (i - Bounds1::lower) * dim2 * dim3 +
            (j - Bounds2::lower) * dim3 +
            (k - Bounds3::lower)
        );
    }
    
public:
    IEC_ARRAY_3D() noexcept : data_{} {}

    // The same bounds with another element type (ARRAY OF STRING(3) from
    // ARRAY OF STRING): converted element by element.
    template<typename U, typename = typename std::enable_if<
        !std::is_same<U, T>::value &&
        std::is_assignable<T&, const U&>::value>::type>
    IEC_ARRAY_3D(const IEC_ARRAY_3D<U, Bounds1, Bounds2, Bounds3>& other) noexcept : data_{} {
        for (size_t i = 0; i < total_size; ++i) data_[i] = other.data()[i];
    }

    template<typename U, typename = typename std::enable_if<
        !std::is_same<U, T>::value &&
        std::is_assignable<T&, const U&>::value>::type>
    IEC_ARRAY_3D& operator=(const IEC_ARRAY_3D<U, Bounds1, Bounds2, Bounds3>& other) noexcept {
        for (size_t i = 0; i < total_size; ++i) data_[i] = other.data()[i];
        return *this;
    }

    // Flat (row-major) initializer-list constructor — mirrors IEC_ARRAY_1D/2D.
    // ST aggregate inits for a 3D array codegen to a flat brace list; fill
    // row-major, ignoring any overflow.
    template<typename U>
    IEC_ARRAY_3D(std::initializer_list<U> init) noexcept : data_{} {
        detail::iec_array_init(data_, total_size, init);
    }

    // Plane/row-nested initializer list — the 3D form of the nested
    // `array_initialization` IEC allows as an element:
    // `ARRAY[0..1,0..1,0..1] OF INT := [[[1,2],[3,4]],[[5,6],[7,8]]]`.
    // Each level fills from its own lower bound, so a short inner list leaves
    // the remainder of that row at its default.
    template<typename U>
    IEC_ARRAY_3D(
        std::initializer_list<std::initializer_list<std::initializer_list<U>>> init) noexcept
        : data_{} {
        size_t i = 0;
        for (const auto& planeInit : init) {
            if (i >= dim1) break;
            size_t j = 0;
            for (const auto& rowInit : planeInit) {
                if (j >= dim2) break;
                size_t k = 0;
                for (const auto& val : rowInit) {
                    if (k >= dim3) break;
                    data_[i * dim2 * dim3 + j * dim3 + k] = val;
                    ++k;
                }
                ++j;
            }
            ++i;
        }
    }

    // Element access (IEC indexing) - no bounds checking.
    // constexpr so &arr(i, j, k) is a constant expression — see the
    // matching note on IEC_ARRAY_1D::operator[] above.
    constexpr var_type& operator()(int64_t i, int64_t j, int64_t k) noexcept {
        return data_[to_linear_index(i, j, k)];
    }

    constexpr const var_type& operator()(int64_t i, int64_t j, int64_t k) const noexcept {
        return data_[to_linear_index(i, j, k)];
    }

    // Bounds-checked access - throws std::out_of_range on invalid index.
    // This is what codegen emits for a subscript in a body, so it has to exist
    // at every rank, not just 1D/2D.
    var_type& at(int64_t i, int64_t j, int64_t k) {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (!Bounds1::in_bounds(i) || !Bounds2::in_bounds(j) || !Bounds3::in_bounds(k)) {
#if STRUCPP_HAS_EXCEPTIONS
            throw std::out_of_range("Array index out of bounds");
#else
            detail::bounds_fault();
#endif
        }
#endif
        return data_[to_linear_index(i, j, k)];
    }

    const var_type& at(int64_t i, int64_t j, int64_t k) const {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (!Bounds1::in_bounds(i) || !Bounds2::in_bounds(j) || !Bounds3::in_bounds(k)) {
#if STRUCPP_HAS_EXCEPTIONS
            throw std::out_of_range("Array index out of bounds");
#else
            detail::bounds_fault();
#endif
        }
#endif
        return data_[to_linear_index(i, j, k)];
    }

    // Size information
    static constexpr size_t size1() noexcept { return dim1; }
    static constexpr size_t size2() noexcept { return dim2; }
    static constexpr size_t size3() noexcept { return dim3; }
    static constexpr size_t dim1_size() noexcept { return dim1; }
    static constexpr size_t dim2_size() noexcept { return dim2; }
    static constexpr size_t dim3_size() noexcept { return dim3; }
    static constexpr int64_t dim1_lower() noexcept { return Bounds1::lower; }
    static constexpr int64_t dim1_upper() noexcept { return Bounds1::upper; }
    static constexpr int64_t dim2_lower() noexcept { return Bounds2::lower; }
    static constexpr int64_t dim2_upper() noexcept { return Bounds2::upper; }
    static constexpr int64_t dim3_lower() noexcept { return Bounds3::lower; }
    static constexpr int64_t dim3_upper() noexcept { return Bounds3::upper; }
    // LOWER_BOUND / UPPER_BOUND (arr, dim), as the ARRAY[*] views answer them.
    static constexpr int rank = 3;
    static constexpr int64_t lower_bound(int dim) noexcept {
        return dim == 1 ? Bounds1::lower
             : dim == 2 ? Bounds2::lower : Bounds3::lower;
    }
    static constexpr int64_t upper_bound(int dim) noexcept {
        return dim == 1 ? Bounds1::upper
             : dim == 2 ? Bounds2::upper : Bounds3::upper;
    }

    // Raw data access
    var_type* data() noexcept { return data_.data(); }
    const var_type* data() const noexcept { return data_.data(); }

    // Iterators (linear traversal)
    auto begin() noexcept { return data_.begin(); }
    auto end() noexcept { return data_.end(); }
    auto begin() const noexcept { return data_.begin(); }
    auto end() const noexcept { return data_.end(); }
};

// Convenience type aliases
// Array1D<T, Lower, Upper> - e.g., Array1D<INT_t, 1, 10> for ARRAY[1..10] OF INT
template<typename T, int64_t Lower, int64_t Upper>
using Array1D = IEC_ARRAY_1D<T, ArrayBounds<Lower, Upper>>;

// The array type A with element type E and the same bounds: the copy an
// ARRAY[*] OF STRING(n) parameter takes of an array of another string length.
template<typename A, typename E> struct array_rebind;
template<typename T, typename B, typename E>
struct array_rebind<IEC_ARRAY_1D<T, B>, E> { using type = IEC_ARRAY_1D<E, B>; };
template<typename T, typename B1, typename B2, typename E>
struct array_rebind<IEC_ARRAY_2D<T, B1, B2>, E> { using type = IEC_ARRAY_2D<E, B1, B2>; };
template<typename T, typename B1, typename B2, typename B3, typename E>
struct array_rebind<IEC_ARRAY_3D<T, B1, B2, B3>, E> {
    using type = IEC_ARRAY_3D<E, B1, B2, B3>;
};
template<typename A, typename E>
using array_rebind_t = typename array_rebind<A, E>::type;

// Array2D<T, L1, U1, L2, U2> - e.g., Array2D<REAL_t, 1, 3, 1, 4> for ARRAY[1..3, 1..4] OF REAL
template<typename T, int64_t L1, int64_t U1, int64_t L2, int64_t U2>
using Array2D = IEC_ARRAY_2D<T, ArrayBounds<L1, U1>, ArrayBounds<L2, U2>>;

// Array3D<T, L1, U1, L2, U2, L3, U3>
template<typename T, int64_t L1, int64_t U1, int64_t L2, int64_t U2, int64_t L3, int64_t U3>
using Array3D = IEC_ARRAY_3D<T, ArrayBounds<L1, U1>, ArrayBounds<L2, U2>, ArrayBounds<L3, U3>>;

// =============================================================================
// Variable-Length Array Views (Phase 3.4)
// Type-erased array views for ARRAY[*] parameters in VAR_IN_OUT
// =============================================================================

/** Tag: the view of a FUNCTION / METHOD VAR_OUTPUT ARRAY[*] the call leaves unbound. */
struct unbound_output_t {};
constexpr unbound_output_t unbound_output{};

namespace detail {
/** An access through an unbound view raises the NullReference fault, naming the parameter kind. */
template<typename T>
inline void view_unbound_check(const T* data, const char* kind = "VAR_IN_OUT") {
    if (data == nullptr) {
#if STRUCPP_HAS_EXCEPTIONS
        throw NullReferenceException(kind);
#else
        iec_runtime_fault(IecFault::NullReference, kind);
#endif
    }
}
/** A whole-array store through a view: the lengths differ (or it is unbound). */
template<typename T>
inline void view_length_fault(const T* data, const char* kind) {
    view_unbound_check(data, kind);
#if STRUCPP_HAS_EXCEPTIONS
    throw std::out_of_range("Array lengths differ in a whole-array assignment");
#else
    bounds_fault();
#endif
}
}  // namespace detail

/**
 * A FUNCTION's ARRAY result passed to a VAR_INPUT ARRAY[*]: the temporary as
 * an lvalue, which lives until the end of the full-expression holding the call.
 */
template<typename A>
inline A& iec_viewed_result(A&& result) noexcept {
    return result;
}

// 1D ArrayView - type-erased wrapper for ARRAY[*] OF T
template<typename T>
class ArrayView1D {
    T* data_;
    int64_t lower_;
    int64_t upper_;
    const char* kind_ = "VAR_IN_OUT";

public:
    // Unbound: a function-block VAR_IN_OUT before its first call. Empty range;
    // an element access raises the NullReference fault (see at()).
    ArrayView1D() noexcept : data_(nullptr), lower_(0), upper_(-1) {}
    // An unbound VAR_OUTPUT: its faults name it so.
    explicit ArrayView1D(unbound_output_t) noexcept
        : data_(nullptr), lower_(0), upper_(-1), kind_("VAR_OUTPUT") {}

    // Construct from any IEC_ARRAY_1D with matching element type
    template<typename Bounds>
    ArrayView1D(IEC_ARRAY_1D<T, Bounds>& arr)
        : data_(&arr[Bounds::lower])
        , lower_(Bounds::lower)
        , upper_(Bounds::upper) {}

    T& operator[](int64_t index) noexcept {
        return data_[index - lower_];
    }

    const T& operator[](int64_t index) const noexcept {
        return data_[index - lower_];
    }

    // Bounds-checked access — the codegen emits .at() for all subscripts so an
    // out-of-range index raises a clean fault instead of corrupting memory.
    T& at(int64_t index) {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (index < lower_ || index > upper_) {
            detail::view_unbound_check(data_, kind_);
#if STRUCPP_HAS_EXCEPTIONS
            throw std::out_of_range("Array index out of bounds");
#else
            detail::bounds_fault();
#endif
        }
#endif
        return data_[index - lower_];
    }

    const T& at(int64_t index) const {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (index < lower_ || index > upper_) {
            detail::view_unbound_check(data_, kind_);
#if STRUCPP_HAS_EXCEPTIONS
            throw std::out_of_range("Array index out of bounds");
#else
            detail::bounds_fault();
#endif
        }
#endif
        return data_[index - lower_];
    }

    static constexpr int rank = 1;
    int64_t lower_bound(int = 1) const noexcept { return lower_; }
    int64_t upper_bound(int = 1) const noexcept { return upper_; }
    int64_t length() const noexcept { return upper_ - lower_ + 1; }

    // Whole-array store `a := b`: the elements in order into the viewed
    // array, which keeps its bounds; another length is a bounds fault.
    template<typename Src>
    void assign(const Src& src) {
        const int64_t from = src.lower_bound(1);
        if (src.upper_bound(1) - from != upper_ - lower_) {
            detail::view_length_fault(data_, kind_);
            return;
        }
        // The lengths match, so every index is in bounds
        for (int64_t k = 0; k <= upper_ - lower_; ++k) {
            data_[k] = src[from + k];
        }
    }
};

// 2D ArrayView - type-erased wrapper for ARRAY[*, *] OF T
template<typename T>
class ArrayView2D {
    T* data_;
    int64_t lower1_, upper1_;
    int64_t lower2_, upper2_;
    int64_t dim2_;
    const char* kind_ = "VAR_IN_OUT";

public:
    // Unbound (see ArrayView1D's default constructor).
    ArrayView2D() noexcept
        : data_(nullptr), lower1_(0), upper1_(-1), lower2_(0), upper2_(-1), dim2_(0) {}
    explicit ArrayView2D(unbound_output_t) noexcept : ArrayView2D() {
        kind_ = "VAR_OUTPUT";
    }

    template<typename Bounds1, typename Bounds2>
    ArrayView2D(IEC_ARRAY_2D<T, Bounds1, Bounds2>& arr)
        : data_(arr.data())
        , lower1_(Bounds1::lower), upper1_(Bounds1::upper)
        , lower2_(Bounds2::lower), upper2_(Bounds2::upper)
        , dim2_(Bounds2::upper - Bounds2::lower + 1) {}

    T& operator()(int64_t i, int64_t j) noexcept {
        return data_[(i - lower1_) * dim2_ + (j - lower2_)];
    }

    const T& operator()(int64_t i, int64_t j) const noexcept {
        return data_[(i - lower1_) * dim2_ + (j - lower2_)];
    }

    // Bounds-checked access — codegen emits .at(i, j) for 2D subscripts.
    T& at(int64_t i, int64_t j) {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (i < lower1_ || i > upper1_ || j < lower2_ || j > upper2_) {
            detail::view_unbound_check(data_, kind_);
#if STRUCPP_HAS_EXCEPTIONS
            throw std::out_of_range("Array index out of bounds");
#else
            detail::bounds_fault();
#endif
        }
#endif
        return data_[(i - lower1_) * dim2_ + (j - lower2_)];
    }

    const T& at(int64_t i, int64_t j) const {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (i < lower1_ || i > upper1_ || j < lower2_ || j > upper2_) {
            detail::view_unbound_check(data_, kind_);
#if STRUCPP_HAS_EXCEPTIONS
            throw std::out_of_range("Array index out of bounds");
#else
            detail::bounds_fault();
#endif
        }
#endif
        return data_[(i - lower1_) * dim2_ + (j - lower2_)];
    }

    static constexpr int rank = 2;
    int64_t lower_bound(int dim) const noexcept { return dim == 1 ? lower1_ : lower2_; }
    int64_t upper_bound(int dim) const noexcept { return dim == 1 ? upper1_ : upper2_; }

    // Whole-array store (see ArrayView1D::assign), row-major.
    template<typename Src>
    void assign(const Src& src) {
        const int64_t f1 = src.lower_bound(1), f2 = src.lower_bound(2);
        if (src.upper_bound(1) - f1 != upper1_ - lower1_ ||
            src.upper_bound(2) - f2 != upper2_ - lower2_) {
            detail::view_length_fault(data_, kind_);
            return;
        }
        for (int64_t i = 0; i <= upper1_ - lower1_; ++i) {
            for (int64_t j = 0; j <= upper2_ - lower2_; ++j) {
                data_[i * dim2_ + j] = src.at(f1 + i, f2 + j);
            }
        }
    }
};

// 3D ArrayView - type-erased wrapper for ARRAY[*, *, *] OF T
template<typename T>
class ArrayView3D {
    T* data_;
    int64_t lower1_, upper1_;
    int64_t lower2_, upper2_;
    int64_t lower3_, upper3_;
    int64_t dim2_, dim3_;
    const char* kind_ = "VAR_IN_OUT";

public:
    // Unbound (see ArrayView1D's default constructor).
    ArrayView3D() noexcept
        : data_(nullptr), lower1_(0), upper1_(-1), lower2_(0), upper2_(-1),
          lower3_(0), upper3_(-1), dim2_(0), dim3_(0) {}
    explicit ArrayView3D(unbound_output_t) noexcept : ArrayView3D() {
        kind_ = "VAR_OUTPUT";
    }

    template<typename Bounds1, typename Bounds2, typename Bounds3>
    ArrayView3D(IEC_ARRAY_3D<T, Bounds1, Bounds2, Bounds3>& arr)
        : data_(arr.data())
        , lower1_(Bounds1::lower), upper1_(Bounds1::upper)
        , lower2_(Bounds2::lower), upper2_(Bounds2::upper)
        , lower3_(Bounds3::lower), upper3_(Bounds3::upper)
        , dim2_(Bounds2::upper - Bounds2::lower + 1)
        , dim3_(Bounds3::upper - Bounds3::lower + 1) {}

    T& operator()(int64_t i, int64_t j, int64_t k) noexcept {
        return data_[offset(i, j, k)];
    }

    const T& operator()(int64_t i, int64_t j, int64_t k) const noexcept {
        return data_[offset(i, j, k)];
    }

    // Bounds-checked access — codegen emits .at(i, j, k) for 3D subscripts.
    T& at(int64_t i, int64_t j, int64_t k) {
        check(i, j, k);
        return data_[offset(i, j, k)];
    }

    const T& at(int64_t i, int64_t j, int64_t k) const {
        check(i, j, k);
        return data_[offset(i, j, k)];
    }

    static constexpr int rank = 3;
    int64_t lower_bound(int dim) const noexcept {
        return dim == 1 ? lower1_ : dim == 2 ? lower2_ : lower3_;
    }
    int64_t upper_bound(int dim) const noexcept {
        return dim == 1 ? upper1_ : dim == 2 ? upper2_ : upper3_;
    }

    // Whole-array store (see ArrayView1D::assign), row-major.
    template<typename Src>
    void assign(const Src& src) {
        const int64_t f1 = src.lower_bound(1), f2 = src.lower_bound(2),
                      f3 = src.lower_bound(3);
        if (src.upper_bound(1) - f1 != upper1_ - lower1_ ||
            src.upper_bound(2) - f2 != upper2_ - lower2_ ||
            src.upper_bound(3) - f3 != upper3_ - lower3_) {
            detail::view_length_fault(data_, kind_);
            return;
        }
        for (int64_t i = 0; i <= upper1_ - lower1_; ++i) {
            for (int64_t j = 0; j <= upper2_ - lower2_; ++j) {
                for (int64_t k = 0; k <= upper3_ - lower3_; ++k) {
                    data_[(i * dim2_ + j) * dim3_ + k] = src.at(f1 + i, f2 + j, f3 + k);
                }
            }
        }
    }

private:
    int64_t offset(int64_t i, int64_t j, int64_t k) const noexcept {
        return ((i - lower1_) * dim2_ + (j - lower2_)) * dim3_ + (k - lower3_);
    }

    void check(int64_t i, int64_t j, int64_t k) const {
#ifndef STRUCPP_NO_BOUNDS_CHECK
        if (i < lower1_ || i > upper1_ || j < lower2_ || j > upper2_ ||
            k < lower3_ || k > upper3_) {
            detail::view_unbound_check(data_, kind_);
#if STRUCPP_HAS_EXCEPTIONS
            throw std::out_of_range("Array index out of bounds");
#else
            detail::bounds_fault();
#endif
        }
#endif
        (void)i; (void)j; (void)k;
    }
};

/**
 * Element-by-element equality of two arrays of the same shape (a STRUCT
 * `=` / `<>` comparing an ARRAY member): `eq(x, y)` for each element pair.
 */
template<typename A, typename F>
inline bool iec_equal_each(const A& a, const A& b, F&& eq) {
    auto j = b.begin();
    for (auto i = a.begin(); i != a.end(); ++i, ++j) {
        if (!eq(*i, *j)) return false;
    }
    return true;
}

/**
 * Call f on every element of a (possibly nested) array, row-major, or on x
 * itself when it is not an array. Used for start-up FB_init calls (feature
 * fb_init): an element is an FB instance, which has no begin().
 */
template<typename T, typename F>
void for_each_element(T& x, F&& f, long) {
    f(x);
}

template<typename T, typename F>
auto for_each_element(T& x, F&& f, int) -> decltype(x.begin(), void()) {
    for (auto& e : x) for_each_element(e, f, 0);
}

template<typename T, typename F>
void for_each_element(T& x, F&& f) {
    for_each_element(x, f, 0);
}

namespace detail {

/** LOWER_BOUND / UPPER_BOUND of `c` at a DIM in 1..rank; any other DIM is a fault at `site`. */
template<typename C, typename D, typename Get>
inline int64_t checked_bound(const C& c, const D& dim, const char* name, iec_site site, Get get) {
#ifndef STRUCPP_NO_BOUNDS_CHECK
    constexpr int rank = std::decay_t<C>::rank;
    if (beyond_int64(dim) || static_cast<long long>(+dim) < 1 ||
        static_cast<long long>(+dim) > rank) {
        fault_text text;
        text.add(name).add(" has no dimension ").add_number(+dim);
        text.add(": the array has ").add_unsigned(static_cast<unsigned>(rank));
        iec_raise_fault(IecFault::ArrayBounds, text, site);
    }
#else
    (void)name; (void)site;
#endif
    return get(c, static_cast<int>(+dim));
}

}  // namespace detail

/** The element type of an ARRAY[*] view. */
template<typename V> struct view_element;
template<typename T> struct view_element<ArrayView1D<T>> { using type = T; };
template<typename T> struct view_element<ArrayView2D<T>> { using type = T; };
template<typename T> struct view_element<ArrayView3D<T>> { using type = T; };

/**
 * The array a function block's VAR_IN_OUT ARRAY[*] view of type V refers to
 * for the argument `arr` of type A: `arr` itself when its element type is the
 * view's, else a copy with the view's element type that copy_back() writes
 * back (ARRAY OF STRING(80) given to ARRAY[*] OF STRING).
 */
template<typename V, typename A,
         bool Same = std::is_same<typename view_element<V>::type,
                                  typename A::element_type>::value>
class ViewArgument {
    A& arr_;

public:
    explicit ViewArgument(A& arr) noexcept : arr_(arr) {}
    A& target() noexcept { return arr_; }
    void copy_back() noexcept {}
};

template<typename V, typename A>
class ViewArgument<V, A, false> {
    A& arr_;
    array_rebind_t<A, typename view_element<V>::type> copy_;

public:
    explicit ViewArgument(A& arr) : arr_(arr) { copy_ = arr_; }
    array_rebind_t<A, typename view_element<V>::type>& target() noexcept { return copy_; }
    void copy_back() { arr_ = copy_; }
};

/** LOWER_BOUND(c, dim): a DIM outside 1..rank is a fault naming it, the POU, line and task. */
template<typename C, typename D>
inline int64_t iec_lower_bound(const C& c, const D& dim, iec_site site) {
    return detail::checked_bound(c, dim, "LOWER_BOUND", site,
        [](const C& a, int d) { return static_cast<int64_t>(a.lower_bound(d)); });
}

/** UPPER_BOUND(c, dim): a DIM outside 1..rank is a fault naming it, the POU, line and task. */
template<typename C, typename D>
inline int64_t iec_upper_bound(const C& c, const D& dim, iec_site site) {
    return detail::checked_bound(c, dim, "UPPER_BOUND", site,
        [](const C& a, int d) { return static_cast<int64_t>(a.upper_bound(d)); });
}

}  // namespace strucpp
