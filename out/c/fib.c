#include <stdio.h>
#include <stdlib.h>
#include "esc_shim.h"

long long fib(long long n);

long long fib(long long n) {
    if (n < 2) {
        return n;
    }
    return fib(n - 1) + fib(n - 2);
}

int main(void) {
    for (long long i = 0; i <= 10; i++) {
        printf("%lld\n", fib(i));
    }
    return 0;
}
