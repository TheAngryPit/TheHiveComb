#define _DARWIN_C_SOURCE
#if defined(__linux__)
#define _XOPEN_SOURCE 700
#endif

#define _POSIX_C_SOURCE 200809L
#include <sys/stat.h>
#include <fcntl.h>
#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <limits.h>
#include <errno.h>
#ifndef PATH_MAX
#define PATH_MAX 4096
#endif
static int path(char out[PATH_MAX], const uint8_t *p, size_t n) {
    if (!p || n == 0 || n >= PATH_MAX || memchr(p, 0, n)) return -1;
    memcpy(out, p, n); out[n] = 0; return 0;
}
static int metadata(const struct stat *s, uint64_t *out, size_t n) {
    if (!out || n != 8 || s->st_size < 0) return -1;
    out[0] = (uint64_t)s->st_dev; out[1] = (uint64_t)s->st_ino;
    out[2] = (uint64_t)s->st_size; out[3] = (uint64_t)s->st_mode;
#if defined(__APPLE__)
    out[4] = s->st_mtimespec.tv_sec; out[5] = s->st_mtimespec.tv_nsec;
    out[6] = s->st_ctimespec.tv_sec; out[7] = s->st_ctimespec.tv_nsec;
#else
    out[4] = s->st_mtim.tv_sec; out[5] = s->st_mtim.tv_nsec;
    out[6] = s->st_ctim.tv_sec; out[7] = s->st_ctim.tv_nsec;
#endif
    return 0;
}
int32_t cv_open(const uint8_t *p, size_t n) { char b[PATH_MAX]; if(path(b,p,n))return -1; return open(b,O_RDONLY|O_NOFOLLOW|O_NONBLOCK); }
int32_t cv_fstat(int32_t fd,uint64_t *out,size_t n) { struct stat s; return fstat(fd,&s) ? -1 : metadata(&s,out,n); }
int32_t cv_lstat(const uint8_t *p,size_t n,uint64_t *out,size_t count) { char b[PATH_MAX]; struct stat s; if(path(b,p,n))return -1; if(lstat(b,&s))return -errno; return metadata(&s,out,count); }
int32_t cv_realpath(const uint8_t *p,size_t n,uint8_t *out,size_t cap) { char b[PATH_MAX], resolved[PATH_MAX]; if(path(b,p,n)||!realpath(b,resolved))return -1; size_t len=strlen(resolved); if(len>cap || len>INT32_MAX)return -1; memcpy(out,resolved,len); return (int32_t)len; }
int32_t cv_read(int32_t fd,uint8_t *out,size_t n) { if(n>INT32_MAX)return -1; ssize_t got=pread(fd,out,n,0); return got<0 ? -1 : (int32_t)got; }
int32_t cv_close(int32_t fd) { return close(fd); }

#include <dirent.h>
#if defined(__APPLE__)
#include <CommonCrypto/CommonDigest.h>
#else
#include <openssl/sha.h>
#endif
uint64_t cv_opendir(const uint8_t *p,size_t n) { char b[PATH_MAX]; if(path(b,p,n))return 0; return (uint64_t)(uintptr_t)opendir(b); }
int32_t cv_readdir(uint64_t dir,uint8_t *out,size_t cap) {
    if(!dir)return -1;
    errno=0; struct dirent *entry=readdir((DIR *)(uintptr_t)dir);
    if(!entry)return errno ? -1 : 0;
    size_t n=strlen(entry->d_name); if(n>cap || n>INT32_MAX)return -1;
    memcpy(out,entry->d_name,n); return (int32_t)n;
}
int32_t cv_closedir(uint64_t dir) { if(!dir)return -1; return closedir((DIR *)(uintptr_t)dir); }
int32_t cv_sha256(const uint8_t *data,size_t n,uint8_t *out,size_t cap) {
    if(cap!=32 || n>UINT32_MAX)return -1;
#if defined(__APPLE__)
    return CC_SHA256(data,(CC_LONG)n,out) ? 0 : -1;
#else
    return SHA256(data,n,out) ? 0 : -1;
#endif
}
