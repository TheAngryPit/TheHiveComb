#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#include "blood.h"
#include "v2.h"

#define LEN(x) (sizeof(x) / sizeof(*x))
static uint64_t out[ROWS], scratch[2 * ROWS + 2 * QMAX + 1];

static int select_task(int i) {
    return select_rows(po, LEN(po), p, LEN(p), q + qo[i], qo[i+1] - qo[i],
                       ROWS, 200, out, ROWS, scratch, LEN(scratch));
}

int main(void) {
    for (int i = 0; i < TASKS; i++) {
        int n = select_task(i);
        if (n != want[i] || (n > 0 && memcmp(out, e + eo[i], n * sizeof(*out)))) {
            fprintf(stderr, "mismatch on task %d\n", i);
            return 1;
        }
    }
    uint64_t hash = 0;
    struct timespec start, end;
    if (clock_gettime(CLOCK_MONOTONIC, &start)) return 1;
    for (int j = 0; j < 2000; j++) {
        for (int i = 0; i < TASKS; i++) {
            int n = select_task(i);
            hash = hash * 31 + n;
            for (int k = 0; k < n; k++) hash = hash * 31 + out[k];
        }
    }
    if (clock_gettime(CLOCK_MONOTONIC, &end)) return 1;
    double ns = (end.tv_sec - start.tv_sec) * 1e9 + end.tv_nsec - start.tv_nsec;
    printf("%lf %llu\n", ns / (2000 * TASKS), (unsigned long long)hash);
    return 0;
}
