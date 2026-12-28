#include <stdint.h>
#include <stddef.h>
#include <string.h>

enum {
    stable,empty,bigger,smaller,exact,oversize,escaped,changed_inode,short_read,
    changed_size,changed_mtime,changed_ctime,failed_close,failed_open,failed_stat,special
};
static int scenario, opened, checked, read_count, closed;
void cv_case(int mode) {scenario=mode;opened=checked=read_count=closed=0;}
static size_t size(void) {
    switch(scenario) {
        case empty: return 0;
        case bigger: return 17;
        case smaller: return 3;
        case exact: return 1048576;
        case oversize: return 1048577;
        default: return 5;
    }
}
static void meta(uint64_t *a) {
    memset(a,0,8*sizeof *a);
    a[0]=1;a[1]=2;a[2]=size();a[3]=scenario==special?0040000:0100000;
    a[4]=10;a[6]=11;
}
int32_t cv_open(const uint8_t *p,size_t n) {
    (void)p;(void)n;
    opened++;
    return scenario==failed_open?-1:3;
}
int32_t cv_fstat(int32_t fd,uint64_t *a,size_t n) {
    if(fd!=3 || n!=8 || scenario==failed_stat)return -1;
    meta(a);
    if(++checked==2){
        if(scenario==changed_size)a[2]++;
        if(scenario==changed_mtime)a[5]++;
        if(scenario==changed_ctime)a[7]++;
    }
    return 0;
}
int32_t cv_lstat(const uint8_t *p,size_t n,uint64_t *a,size_t count) {
    (void)p;(void)n;
    if(count!=8)return -1;
    meta(a);
    if(!opened)a[2]=5;
    if(scenario==changed_inode && opened)a[1]++;
    return 0;
}
int32_t cv_realpath(const uint8_t *p,size_t n,uint8_t *a,size_t cap) {
    (void)p;(void)n;
    const char *v=scenario==escaped?"/root2/file":"/root/file";
    size_t len=strlen(v);
    if(cap<len)return -1;
    memcpy(a,v,len);
    return (int32_t)len;
}
int32_t cv_read(int32_t fd,uint8_t *a,size_t n) {
    if(fd!=3||n!=size())return -1;
    read_count++;
    if(n)memset(a,0x71,n);
    return scenario==short_read?4:(int32_t)n;
}
int32_t cv_close(int32_t fd) {
    closed++;
    return fd==3 && scenario!=failed_close?0:-1;
}
int32_t cv_consistent(void) {
    int expected_read=scenario<=exact || (scenario>=short_read&&scenario<=failed_close);
    return opened==1 && closed==(scenario!=failed_open) && read_count==expected_read;
}
