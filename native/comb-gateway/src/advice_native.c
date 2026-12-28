#include <stdint.h>
#include <stddef.h>
#include <limits.h>
#include <unicode/uchar.h>
#if defined(__APPLE__)
#include <CommonCrypto/CommonDigest.h>
#else
#include <openssl/sha.h>
#endif
int32_t comb_advice_sha256(const uint8_t *input,size_t n,uint8_t *output,size_t cap) {
 if(cap!=32 || n>UINT_MAX)return -1;
#if defined(__APPLE__)
 return CC_SHA256(input,(CC_LONG)n,output)?0:-1;
#else
 return SHA256(input,n,output)?0:-1;
#endif
}

uint32_t comb_advice_simple_fold(uint32_t c) { return (uint32_t)u_foldCase((UChar32)c,U_FOLD_CASE_DEFAULT); }
