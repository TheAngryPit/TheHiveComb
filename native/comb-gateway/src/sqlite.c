#include <sqlite3.h>
#include <stdatomic.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <string.h>
#include <errno.h>
#include <limits.h>

// One background reader at a time. Only its connection installs this callback.
static _Atomic int cancel_read;
void comb_rank_cancel(int value) { atomic_store_explicit(&cancel_read,value,memory_order_relaxed); }
int comb_rank_cancelled(void) { return atomic_load_explicit(&cancel_read,memory_order_relaxed); }
static int cancelled(void *unused) { (void)unused; return comb_rank_cancelled(); }

sqlite3 *comb_sqlite_open(const char *p, size_t n, int create, int timeout) {
    if (!sqlite3_threadsafe() || !n || n >= PATH_MAX || memchr(p, 0, n) || timeout < 0) return NULL;
    char path[PATH_MAX]; memcpy(path,p,n); path[n]=0;
    struct stat s, after;
    if (lstat(path,&s)) {
        if (create!=1 || errno!=ENOENT) return NULL;
        int fd=open(path,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600);
        if (fd<0) {
            if (errno!=EEXIST || lstat(path,&s)) return NULL;
        } else {
            int rc=fstat(fd,&s);
            if (close(fd) || rc) return NULL;
        }
    }
    if (!S_ISREG(s.st_mode) || s.st_uid!=getuid() || (s.st_mode&077)) return NULL;
    sqlite3 *db=NULL;
    int mode=create==2?SQLITE_OPEN_READONLY:SQLITE_OPEN_READWRITE;
    if (sqlite3_open_v2(path,&db,mode|SQLITE_OPEN_NOFOLLOW,NULL) ||
        lstat(path,&after) || !S_ISREG(after.st_mode) || after.st_uid!=getuid() ||
        (after.st_mode&077) || s.st_dev!=after.st_dev || s.st_ino!=after.st_ino ||
        sqlite3_busy_timeout(db,timeout)) {
        sqlite3_close(db);
        return NULL;
    }
    if (create==2) sqlite3_progress_handler(db,10000,cancelled,NULL);
    return db;
}

sqlite3_stmt *comb_sqlite_prepare(sqlite3 *db, const char *q, size_t n) {
    if (!db || !n || n>INT_MAX || memchr(q,0,n)) return NULL;
    sqlite3_stmt *stmt=NULL;
    const char *tail=NULL;
    if (sqlite3_prepare_v2(db,q,(int)n,&stmt,&tail) || tail!=q+n) {
        sqlite3_finalize(stmt);
        return NULL;
    }
    return stmt;
}

int comb_sqlite_bind_text(sqlite3_stmt *stmt, int index, const char *p, size_t n) {
    if (n>INT_MAX) return SQLITE_TOOBIG;
    return sqlite3_bind_text(stmt,index,n?p:"",(int)n,SQLITE_TRANSIENT);
}

int comb_sqlite_column(sqlite3_stmt *stmt, int index, unsigned char *out, size_t cap) {
    const unsigned char *p=sqlite3_column_text(stmt,index);
    int n=sqlite3_column_bytes(stmt,index);
    if (!p || n<0 || (size_t)n>cap) return -1;
    if (n) memcpy(out,p,(size_t)n);
    return n;
}
