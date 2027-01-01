#include <errno.h>
#include <pwd.h>
#include <stdio.h>
#include <fcntl.h>
#include <limits.h>
#include <openssl/sha.h>
#include <openssl/hmac.h>
#include <openssl/rand.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

static int to_path(char out[PATH_MAX],const uint8_t *in,size_t n) {
    if(!n || n>=PATH_MAX || memchr(in,0,n)) return 0;
    memcpy(out,in,n);
    out[n]=0;
    return 1;
}
static int same(const struct stat *a,const struct stat *b) {
    return a->st_dev==b->st_dev && a->st_ino==b->st_ino && a->st_uid==b->st_uid
        && a->st_mode==b->st_mode && a->st_nlink==b->st_nlink && a->st_size==b->st_size
#if defined(__APPLE__)
        && a->st_ctimespec.tv_sec==b->st_ctimespec.tv_sec && a->st_ctimespec.tv_nsec==b->st_ctimespec.tv_nsec
#else
        && a->st_ctim.tv_sec==b->st_ctim.tv_sec && a->st_ctim.tv_nsec==b->st_ctim.tv_nsec
#endif
        ;
}
static int ancestors(char *path,int written) {
    if(path[0]!='/') return 0;
    char *end=path;
    do {
        end=strchr(end+1,'/');
        if(end) *end=0;
        struct stat st;
        int ok=lstat(path,&st)==0;
        if(end) *end='/';
        if(!ok) return 0;
        if(written && S_ISLNK(st.st_mode)) {
            if(st.st_uid!=0) return 0;
        } else if(!S_ISDIR(st.st_mode) || (st.st_uid!=0 && st.st_uid!=getuid())
           || ((st.st_mode&022) && !(st.st_uid==0 && (st.st_mode&S_ISVTX)))) return 0;
    } while(end);
    return 1;
}
static int private_dir(int fd) {
    struct stat s;
    return fd>=0 && !fstat(fd,&s) && S_ISDIR(s.st_mode) && s.st_uid==getuid() && !(s.st_mode&077);
}
static int directory(char *path) {
    char actual[PATH_MAX];
    struct stat st,owned;
    if(!ancestors(path,1) || lstat(path,&st) || S_ISLNK(st.st_mode) || !realpath(path,actual)
        || !ancestors(actual,0)) return -1;
    int fd=open(actual,O_DIRECTORY|O_RDONLY|O_NOFOLLOW|O_CLOEXEC);
    if(fd>=0 && (!private_dir(fd) || fstat(fd,&owned) || st.st_ino!=owned.st_ino || st.st_dev!=owned.st_dev)) {
        close(fd);
        return -1;
    }
    return fd;
}
static int owner_mode;
int32_t comb_hosted(void) { return owner_mode; }
int32_t comb_owner(const uint8_t *root,size_t rn) {
    char path[PATH_MAX];
    if(!to_path(path,root,rn)) return 0;
    int fd=directory(path);
    if(fd<0) return 0;
    struct stat marker;
    int clean=fstatat(fd,".comb-native-test",&marker,AT_SYMLINK_NOFOLLOW)<0 && errno==ENOENT;
    int registry=openat(fd,"harnesses",O_DIRECTORY|O_RDONLY|O_NOFOLLOW|O_CLOEXEC);
    owner_mode=clean && private_dir(registry);
    if(registry>=0) close(registry);
    close(fd);
    return owner_mode;
}
int32_t comb_local_read(const uint8_t *root,size_t rn,const uint8_t *sub,size_t sn,
                        const uint8_t *file,size_t fn,uint8_t *out,size_t cap) {
    char path[PATH_MAX],folder[PATH_MAX],name[PATH_MAX];
    if(!to_path(path,root,rn) || !to_path(name,file,fn) || strchr(name,'/') || !strcmp(name,".") || !strcmp(name,"..")) return -1;
    int dir=directory(path);
    if(dir<0) return -1;
    int rc=-1;
    if(sn) {
        if(!to_path(folder,sub,sn) || strchr(folder,'/') || !strcmp(folder,".") || !strcmp(folder,"..")) goto done;
        int child=openat(dir,folder,O_DIRECTORY|O_RDONLY|O_NOFOLLOW|O_CLOEXEC);
        if(child<0) {if(errno==ENOENT)rc=-2; goto done;}
        close(dir);
        dir=child;
        if(!private_dir(dir)) goto done;
    }
    int fd=openat(dir,name,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC);
    if(fd<0) {if(errno==ENOENT)rc=-2; goto done;}
    struct stat st,after;
    if(fstat(fd,&st) || !S_ISREG(st.st_mode) || st.st_uid!=getuid() || st.st_nlink!=1
        || st.st_size<0) goto end;
    if(st.st_mode&077) {rc=-4; goto end;}
    if((uint64_t)st.st_size>cap) {rc=-3; goto end;}
    size_t read_n=0;
    while(read_n<(size_t)st.st_size) {
        ssize_t n=read(fd,out+read_n,(size_t)st.st_size-read_n);
        if(n<0 && errno==EINTR) continue;
        if(n<=0) goto end;
        read_n+=(size_t)n;
    }
    if(!fstatat(dir,name,&after,AT_SYMLINK_NOFOLLOW) && same(&st,&after)) rc=(int32_t)read_n;
end:
    close(fd);
done:
    close(dir);
    return rc;
}
int32_t comb_sibling(const uint8_t *a,size_t na,const uint8_t *b,size_t nb) {
    char p[PATH_MAX],q[PATH_MAX],x[PATH_MAX],y[PATH_MAX];
    if(!to_path(p,a,na) || !to_path(q,b,nb) || !realpath(p,x) || !realpath(q,y)) return 0;
    char *slash=strrchr(x,'/');
    if(!slash || slash==x || !strcmp(x,y) || strcmp(q,y)) return 0;
    size_t nx=strlen(x),ny=strlen(y);
    if((ny>nx && !memcmp(x,y,nx) && y[nx]=='/') ||
       (nx>ny && !memcmp(x,y,ny) && x[ny]=='/')) return 0;
    if(!strncmp(x,y,(size_t)(slash-x)+1)) return 1;
    if(!owner_mode) return 0;
    struct passwd account,*result=NULL;
    char storage[16384];
    if(getpwuid_r(getuid(),&account,storage,sizeof storage,&result) || !result) return 0;
    const char *home=account.pw_dir;
    size_t n=strlen(home);
    if(n<=1 || nx<=n || ny<=n || strncmp(home,x,n) || strncmp(home,y,n)
        || x[n]!='/' || y[n]!='/') return 0;
    for(;;) {
        struct stat st;
        if(lstat(y,&st) || !S_ISDIR(st.st_mode) || st.st_uid!=getuid() || (st.st_mode&022)) return 0;
        char *last=strrchr(y,'/');
        if(!last) return 0;
        if((size_t)(last-y)<n) return 1;
        *last=0;
    }
}
int32_t comb_digest(const uint8_t *b,size_t len,uint8_t *out,size_t n) {
    if(n!=64) return -1;
    uint8_t bytes[32];
    if(!SHA256(b,len,bytes)) return -1;
    static const char hex[]="0123456789abcdef";
    for(size_t i=0;i<32;i++) {out[i*2]=hex[bytes[i]>>4];out[i*2+1]=hex[bytes[i]&15];}
    return 0;
}
int32_t comb_rand(uint8_t *out,size_t n) {
    return n<=INT_MAX && RAND_bytes(out,(int)n)==1 ? 0:-1;
}
int64_t comb_time(void) {
    struct timespec now;
    clock_gettime(CLOCK_REALTIME,&now);
    return (int64_t)now.tv_sec*1000 + now.tv_nsec/1000000;
}
int32_t comb_mac(const uint8_t *key,size_t kn,const uint8_t *msg,size_t n,uint8_t *out,size_t cap) {
    unsigned int written=0;
    if(kn>INT_MAX || cap!=32) return -1;
    return HMAC(EVP_sha256(),key,(int)kn,msg,n,out,&written) && written==32 ? 0:-1;
}
int32_t comb_append(const uint8_t *root,size_t rn,const uint8_t *filename,size_t fn,const uint8_t *data,size_t sz) {
    char path[PATH_MAX],name[PATH_MAX];
    if(!to_path(path,root,rn) || !to_path(name,filename,fn) || strchr(name,'/') || !strcmp(name,".") || !strcmp(name,"..")) return -1;
    int dir=directory(path);
    if(dir<0) return -1;
    int fd=openat(dir,name,O_APPEND|O_WRONLY|O_CREAT|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC,0600);
    close(dir);
    if(fd<0) return -1;
    struct stat s;
    int rc=-1;
    if(!fstat(fd,&s) && S_ISREG(s.st_mode) && s.st_uid==getuid() && !(s.st_mode&077) && s.st_nlink==1) {
        ssize_t n;
        do n=write(fd,data,sz);while(n<0 && errno==EINTR);
        if(n>=0 && (size_t)n==sz) rc=0;
    }
    close(fd);
    return rc;
}
int32_t comb_iso(uint8_t *out,size_t cap) {
    int64_t ms=comb_time();
    time_t t=(time_t)(ms/1000);
    struct tm utc;
    if(cap<25 || !gmtime_r(&t,&utc) || strftime((char*)out,cap,"%Y-%m-%dT%H:%M:%S",&utc)!=19) return -1;
    return snprintf((char*)out+19,cap-19,".%03dZ",(int)(ms%1000))==5?0:-1;
}
