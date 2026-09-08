/**
 * esc runtime shim for C/ObjC targets (MATRIX-TYPES §2 n.3, MATRIX-CORE §6).
 * Emitted verbatim as `esc_shim.h` next to the program. Immutable-string
 * helpers plus line input; single header keeps output self-contained.
 */
export const ESC_SHIM_H = `#ifndef ESC_SHIM_H
#define ESC_SHIM_H

/* esc runtime shim (generated). Helpers for immutable strings and input. */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static char* esc_strcat(const char* a, const char* b) {
    size_t la = strlen(a), lb = strlen(b);
    char* out = (char*)malloc(la + lb + 1);
    if (!out) return NULL;
    memcpy(out, a, la);
    memcpy(out + la, b, lb);
    out[la + lb] = '\\0';
    return out;
}

static int esc_contains(const char* a, const char* b) {
    return strstr(a, b) != NULL;
}

static int esc_startswith(const char* a, const char* b) {
    return strncmp(a, b, strlen(b)) == 0;
}

static int esc_endswith(const char* a, const char* b) {
    size_t la = strlen(a), lb = strlen(b);
    return la >= lb && strcmp(a + la - lb, b) == 0;
}

static char* esc_readline(const char* prompt) {
    printf("%s\\n", prompt);
    size_t cap = 256, len = 0;
    char* buf = (char*)malloc(cap);
    int c;
    while ((c = getchar()) != EOF && c != '\\n') {
        if (len + 1 >= cap) {
            cap *= 2;
            buf = (char*)realloc(buf, cap);
        }
        buf[len++] = (char)c;
    }
    buf[len] = '\\0';
    return buf;
}

static char* esc_int_to_str(long long v) {
    char* s = (char*)malloc(32);
    snprintf(s, 32, "%lld", v);
    return s;
}

static char* esc_real_to_str(double v) {
    char* s = (char*)malloc(64);
    snprintf(s, 64, "%g", v);
    return s;
}

/* ---- typed dynamic lists (MATRIX-TYPES §3) ---- */

#include <stdarg.h>

#define ESC_LIST_BODY(T, Name) \
    typedef struct { T* items; size_t len; size_t cap; } Name; \
    static Name* Name##_new(void) { \
        Name* l = (Name*)calloc(1, sizeof(Name)); \
        return l; \
    } \
    static void Name##_push(Name* l, T v) { \
        if (l->len == l->cap) { \
            l->cap = l->cap ? l->cap * 2 : 8; \
            l->items = (T*)realloc(l->items, l->cap * sizeof(T)); \
        } \
        l->items[l->len++] = v; \
    } \
    static void Name##_insert(Name* l, size_t idx, T v) { \
        Name##_push(l, v); \
        memmove(l->items + idx + 1, l->items + idx, (l->len - idx - 1) * sizeof(T)); \
        l->items[idx] = v; \
    }

ESC_LIST_BODY(long long, EscIntList)
ESC_LIST_BODY(double, EscRealList)
ESC_LIST_BODY(const char*, EscStrList)

#define ESC_LIST_LIT(Name, T) \
    static Name* Name##_lit(size_t n, ...) { \
        va_list ap; \
        va_start(ap, n); \
        Name* l = Name##_new(); \
        for (size_t i = 0; i < n; i++) Name##_push(l, va_arg(ap, T)); \
        va_end(ap); \
        return l; \
    }

ESC_LIST_LIT(EscIntList, long long)
ESC_LIST_LIT(EscRealList, double)
ESC_LIST_LIT(EscStrList, const char*)

/* ---- string-keyed dictionary shim (MATRIX-TYPES §5) ---- */

typedef struct { EscStrList* keys; EscStrList* vals; } EscDict;

static EscDict* EscDict_new(void) {
    EscDict* d = (EscDict*)calloc(1, sizeof(EscDict));
    d->keys = EscStrList_new();
    d->vals = EscStrList_new();
    return d;
}

static void EscDict_put(EscDict* d, const char* k, const char* v) {
    for (size_t i = 0; i < d->keys->len; i++) {
        if (strcmp(d->keys->items[i], k) == 0) {
            d->vals->items[i] = v;
            return;
        }
    }
    EscStrList_push(d->keys, k);
    EscStrList_push(d->vals, v);
}

static const char* EscDict_get(EscDict* d, const char* k) {
    for (size_t i = 0; i < d->keys->len; i++) {
        if (strcmp(d->keys->items[i], k) == 0) return d->vals->items[i];
    }
    return "";
}

static size_t EscDict_len(EscDict* d) {
    return d->keys->len;
}

static EscDict* EscDict_lit(size_t n, ...) {
    va_list ap;
    va_start(ap, n);
    EscDict* d = EscDict_new();
    for (size_t i = 0; i < n; i++) {
        const char* k = va_arg(ap, const char*);
        const char* v = va_arg(ap, const char*);
        EscDict_put(d, k, v);
    }
    va_end(ap);
    return d;
}

#endif /* ESC_SHIM_H */
`;
