#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include "esc_shim.h"

static long long counter = 0;

long long sumTo(long long n);

long long sumTo(long long n) {
    long long total = 0;
    while (total < n) {
        total += 1;
    }
    return total;
}

int main(void) {
    const char* who = esc_readline("your name? ");
    printf("%s\n", esc_strcat("hello, ", who));
    for (long long i = 1; i <= 10; i++) {
        if (i % 2 == 0) {
            continue;
        }
        counter += i;
    }
    printf("%lld\n", counter);
    EscIntList* xs = EscIntList_lit(3, (long long)(1), (long long)(2), (long long)(3));
    for (size_t escJ = 0; escJ < (xs)->len; escJ++) {
        long long x = (xs)->items[escJ];
        double xf = (double)(x);
        xf *= 2;
        printf("%f\n", xf);
    }
    const char* s = "abc";
    if (esc_contains(s, "b")) {
        printf("%s\n", "has b");
    } else if (esc_startswith(s, "z")) {
        printf("%s\n", "starts z");
    } else {
        printf("%s\n", "nothing");
    }
    double p = pow(2, 10);
    long long q = 7 / 2;
    long long r = 7 % 2;
    printf("%f\n", p);
    printf("%lld\n", q);
    printf("%lld\n", r);
    for (long long escI = 0; escI < 3; escI++) {
        counter += 1;
    }
    printf("%lld\n", counter);
    while (!(counter > 100)) {
        break;
    }
    return 0;
}
