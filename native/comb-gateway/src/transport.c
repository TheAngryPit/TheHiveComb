#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <llhttp.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <signal.h>
#include <stdatomic.h>
_Static_assert(ATOMIC_INT_LOCK_FREE==2, "Signal-safe stop flag requires lock-free int atomics");
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

enum { CAP=128, BLOCK=16384, HEADERS=16384, BODY=1048576 };
enum { READING, ADMIT, REQUEST, SENT, GONE, TOO_LARGE, INVALID, SENDING, DEFERRED };
enum { METHOD, URL, HOST, ORIGIN, AUTH, TYPE, PROTOCOL, FIELDS };
struct field { const char *ptr; size_t len; };
struct client {
    int fd, state, persistent, admitted, keep_result, rejected_length;
    int64_t deadline;
    size_t off, end, used, name_len, fields_mask;
    size_t len, cap, sent, size;
    struct field h[FIELDS];
    uint8_t *body, *reply;
    char *name;
    char raw[BLOCK], headers[HEADERS];
    llhttp_t parser;
};

static struct client *clients[CAP];
int comb_provider_ready(void);
int comb_provider_wait(struct pollfd *fds,int count,int timeout);
void comb_provider_free(int32_t id);
void comb_provider_shutdown(void);
void comb_provider_cancel(int32_t slot);
static int listener=-1;
enum { GRACE_CAP=16, GRACE_MS=5 };
struct retiring { int fd; int64_t until; };
static struct retiring retired[GRACE_CAP];
static int retiring_count;
static void expire(int64_t now,int limit) {
    int i=0;
    while(i<retiring_count && (retired[i].until<=now || retiring_count-i>limit)) close(retired[i++].fd);
    if(i) {
        retiring_count-=i;
        memmove(retired,retired+i,(size_t)retiring_count*sizeof(*retired));
    }
}
static _Atomic int stopping;
static llhttp_settings_t callbacks;
static const char *names[FIELDS]={NULL,NULL,"host","origin","authorization","content-type","mcp-protocol-version"};
static void stop(int unused) { (void)unused; atomic_store_explicit(&stopping,1,memory_order_relaxed); }
int64_t comb_mono(void) {
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC,&now);
    return (int64_t)now.tv_sec*1000 + now.tv_nsec/1000000;
}
static void destroy(int i) {
    struct client *c=clients[i];
    if(!c) return;
    if(c->fd>=0) close(c->fd);
    free(c->body);
    free(c->reply);
    free(c);
    clients[i]=NULL;
}
static void reset(struct client *c) {
    free(c->body);
    free(c->reply);
    c->body=c->reply=NULL;
    c->len=c->cap=c->sent=c->size=0;
    c->state=READING;
    c->admitted=c->persistent=c->keep_result=c->rejected_length=0;
    c->used=c->name_len=c->fields_mask=0;
    c->deadline=comb_mono()+15000;
    memset(c->h,0,sizeof(c->h));
    llhttp_init(&c->parser,HTTP_REQUEST,&callbacks);
    c->parser.data=c;
}
static int append(struct client *c, const char *s, size_t n) {
    if(n>HEADERS-c->used) return HPE_USER;
    memcpy(c->headers+c->used,s,n);
    c->used+=n;
    return 0;
}
static int url(llhttp_t *p,const char *s,size_t n) {
    struct client *c=p->data;
    c->h[URL].ptr=c->headers;
    c->h[URL].len+=n;
    return append(c,s,n);
}
static int field(llhttp_t *p,const char *s,size_t n) {
    struct client *c=p->data;
    if(!c->name_len) c->name=c->headers+c->used;
    c->name_len+=n;
    return append(c,s,n);
}
static int value(llhttp_t *p,const char *s,size_t n) {
    return append(p->data,s,n);
}
static int finish_header(llhttp_t *p) {
    struct client *c=p->data;
    if(!c->name_len || c->admitted) return HPE_USER;
    for(int k=HOST;k<FIELDS;k++) {
        if(strlen(names[k])!=c->name_len || strncasecmp(names[k],c->name,c->name_len)) continue;
        if(c->fields_mask & (1u<<k)) return HPE_USER;
        c->fields_mask |= 1u<<k;
        char *v=c->name+c->name_len;
        size_t n=(size_t)(c->headers+c->used-v);
        while(n && (v[n-1]==' ' || v[n-1]=='\t')) n--;
        c->h[k]=(struct field){v,n};
    }
    c->name_len=0;
    return 0;
}
static int headers(llhttp_t *p) {
    struct client *c=p->data;
    const char *method=llhttp_method_name(llhttp_get_method(p));
    if(p->upgrade || !method) return HPE_USER;
    c->h[METHOD]=(struct field){method,strlen(method)};
    c->state=ADMIT;
    return HPE_PAUSED;
}
static int data(llhttp_t *p,const char *s,size_t n) {
    struct client *c=p->data;
    if(n>BODY-c->len) { c->state=TOO_LARGE; return HPE_USER; }
    if(!n) return 0;
    if(n>c->cap-c->len) {
        size_t cap=c->cap?c->cap:1024;
        while(cap<c->len+n) cap*=2;
        uint8_t *next=realloc(c->body,cap);
        if(!next) return HPE_USER;
        c->body=next;
        c->cap=cap;
    }
    memcpy(c->body+c->len,s,n);
    c->len+=n;
    return 0;
}
static int done(llhttp_t *p) {
    struct client *c=p->data;
    c->persistent=llhttp_should_keep_alive(p);
    c->state=REQUEST;
    return HPE_PAUSED;
}
static void parse(struct client *c) {
    const char *start=c->raw+c->off;
    llhttp_errno_t rc=llhttp_execute(&c->parser,start,c->end-c->off);
    if(rc==HPE_PAUSED) {
        const char *at=llhttp_get_error_pos(&c->parser);
        if(!at || at<start || at>c->raw+c->end) { c->state=INVALID; return; }
        c->off=(size_t)(at-c->raw);
    } else {
        c->off=c->end;
        if(rc!=HPE_OK && c->state!=TOO_LARGE) c->state=INVALID;
    }
}
static int nonblocking(int fd) {
    return fcntl(fd,F_SETFL,O_NONBLOCK)==0 && fcntl(fd,F_SETFD,FD_CLOEXEC)==0;
}
int32_t comb_net_start(int32_t port) {
    if(port<0 || port>65535 || listener>=0) return -1;
    struct sockaddr_in addr={.sin_family=AF_INET,.sin_port=htons((unsigned short)port),
        .sin_addr={.s_addr=htonl(INADDR_LOOPBACK)}};
    socklen_t len=sizeof(addr);
    int reuse=1;
    listener=socket(AF_INET,SOCK_STREAM,0);
    if(listener<0 || !nonblocking(listener) || setsockopt(listener,SOL_SOCKET,SO_REUSEADDR,&reuse,sizeof(reuse))
        || bind(listener,(struct sockaddr *)&addr,len)
        || getsockname(listener,(struct sockaddr *)&addr,&len) || listen(listener,CAP)) {
        if(listener>=0) close(listener);
        listener=-1;
        return -1;
    }
    llhttp_settings_init(&callbacks);
    callbacks.on_url=url;
    callbacks.on_header_field=field;
    callbacks.on_header_value=value;
    callbacks.on_header_value_complete=finish_header;
    callbacks.on_headers_complete=headers;
    callbacks.on_body=data;
    callbacks.on_message_complete=done;
    signal(SIGPIPE,SIG_IGN);
    signal(SIGTERM,stop);
    signal(SIGINT,stop);
    return ntohs(addr.sin_port);
}
void comb_net_stop(void) {
    expire(0,0);
    comb_provider_shutdown();
    for(int i=0;i<CAP;i++) destroy(i);
    if(listener>=0) close(listener);
    listener=-1;
}
static void accept_one(void) {
    int fd=accept(listener,NULL,NULL);
    if(fd<0) return;
    if(nonblocking(fd)) for(int i=0;i<CAP;i++) if(!clients[i]) {
        struct client *c=calloc(1,sizeof *c);
        if(!c) break;
        int on=1;
        setsockopt(fd,IPPROTO_TCP,TCP_NODELAY,&on,sizeof(on));
        c->fd=fd;
        reset(c);
        clients[i]=c;
        return;
    }
    close(fd);
}
static int again(void) {return errno==EINTR || errno==EAGAIN || errno==EWOULDBLOCK;}
static void disconnected(struct client *c) {
    if(c->state==DEFERRED && c->keep_result && c->fd>=0) {
        close(c->fd);
        c->fd=-1;
        c->persistent=0;
        return;
    }
    c->state=GONE;
}
static void flush(struct client *c) {
    ssize_t n=send(c->fd,c->reply+c->sent,c->size-c->sent,0);
    if(n>0) {
        c->sent+=(size_t)n;
        if(c->sent==c->size) c->state=SENT;
    } else if(n==0 || !again()) c->state=GONE;
}
int32_t comb_net_event(int32_t timeout) {
    static int cursor;
    struct pollfd fds[CAP+1];
    // Partial reads and interrupted waits share one budget. A zero timeout still polls once.
    const int64_t deadline=comb_mono()+timeout;
    int polled=0;
    while(!stopping) {
        if(retiring_count) expire(comb_mono(),GRACE_CAP);
        int provider=comb_provider_ready();
        if(provider == -2) return -2;
        if(provider>=0) {
            int slot=provider%CAP;
            if(clients[slot] && clients[slot]->state==DEFERRED) return ((provider/CAP)<<16)|(slot<<8)|9;
            comb_provider_free(provider);
        }
        int n=1, ids[CAP+1];
        fds[0]=(struct pollfd){listener,POLLIN,0};
        int64_t now=comb_mono();
        for(int j=0;j<CAP;j++){
            int i=(cursor+j)%CAP;
            struct client *c=clients[i];
            if(!c) continue;
            if(c->state==READING && c->end>c->off) parse(c);
            if(c->state!=SENT && c->deadline<now) c->state=GONE;
            if(c->state!=READING && c->state!=SENDING && c->state!=DEFERRED) {
                cursor=(i+1)%CAP;
                return (i<<8)|c->state;
            }
            if(c->fd<0) continue;
            ids[n]=i;
            fds[n++]=(struct pollfd){c->fd,c->state==READING?POLLIN:c->state==SENDING?POLLOUT:c->end==c->off?POLLIN:0,0};
        }
        now=comb_mono();
        if(polled && now>=deadline) return 0;
        int64_t until=deadline;
        if(retiring_count && retired[0].until<until) until=retired[0].until;
        int delay=until>now?(int)(until-now):0;
        polled=1;
        int k=comb_provider_wait(fds,n,delay);
        if(k==-2) return -2;
        if(!k) return 0;
        if(k<0) {
            if(errno==EINTR) continue;
            return -2;
        }
        if(fds[0].revents&POLLIN) {
            if(retiring_count && n+retiring_count>CAP) expire(0,CAP-n);
            accept_one();
        }
        for(int j=1;j<n;j++) {
            struct client *c=clients[ids[j]];
            int flags=fds[j].revents;
            if(flags&(POLLERR|POLLNVAL|POLLHUP)) { disconnected(c); continue; }
            if(flags&POLLOUT) flush(c);
            if(flags&POLLIN) {
                ssize_t count=recv(c->fd,c->raw,sizeof(c->raw),0);
                if(count>0) {c->off=0; c->end=(size_t)count;}
                else if(count==0 || !again()) disconnected(c);
            }
        }
    }
    for(int i=0;i<CAP;i++) {
        if(clients[i] && clients[i]->state==SENT) return (i<<8)|SENT;
    }
    return -1;
}
static struct client *get(int i) {return i>=0 && i<CAP ? clients[i] : NULL;}
int32_t comb_net_header(int32_t i,int32_t key,uint8_t *dst,size_t cap) {
    struct client *c=get(i);
    if(!c || key<0 || key>=FIELDS || c->h[key].len>cap) return -1;
    if(c->h[key].len) memcpy(dst,c->h[key].ptr,c->h[key].len);
    return (int32_t)c->h[key].len;
}
void comb_net_keep_result(int32_t i) {
    struct client *c=get(i);
    if(c && c->state==REQUEST) c->keep_result=1;
}
int32_t comb_net_end_preload(int32_t i) {
    struct client *c=get(i);
    if(c) c->keep_result=0;
    return !c || c->fd<0;
}
void comb_net_defer_rank(int32_t i) {
    struct client *c=get(i);
    if(c) {c->state=DEFERRED;c->deadline=comb_mono()+60000;}
}
void comb_net_defer(int32_t i) {
    struct client *c=get(i);
    if(c) {c->state=DEFERRED;c->deadline=comb_mono()+12000;}
}
void comb_net_admit(int32_t i) {
    struct client *c=get(i);
    if(!c || c->state!=ADMIT) return;
    if((c->parser.flags&F_CONTENT_LENGTH) && c->parser.content_length>BODY) {
        c->rejected_length=1;
        c->state=TOO_LARGE;
        return;
    }
    c->admitted=1;
    c->state=READING;
    llhttp_resume(&c->parser);
    parse(c);
}
int32_t comb_net_read(int32_t i,uint8_t *dst,size_t cap) {
    struct client *c=get(i);
    if(!c || c->state!=REQUEST) return -1;
    if(cap) {
        if(cap<c->len) return -1;
        if(c->len) memcpy(dst,c->body,c->len);
    }
    return (int32_t)c->len;
}
void comb_net_reply(int32_t i,int32_t code,const uint8_t *body,size_t n) {
    struct client *c=get(i);
    if(!c) return;
    if(c->fd<0) {c->state=GONE;return;}
    const char *reason=code==200?"OK":code==202?"Accepted":code==204?"No Content":code==400?"Bad Request":
        code==401?"Unauthorized":code==403?"Forbidden":code==404?"Not Found":code==405?"Method Not Allowed":
        code==413?"Content Too Large":code==415?"Unsupported Media Type":"Server Error";
    if(n>SIZE_MAX-512 || c->reply || !(c->reply=malloc(n+512))) {c->state=GONE;return;}
    int head=snprintf((char *)c->reply,512,
        "HTTP/1.1 %d %s\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n"
        "%s%sContent-Length: %zu\r\nConnection: %s\r\n\r\n",
        code,reason,n?"Content-Type: application/json; charset=utf-8\r\n":"",
        code==405?"Allow: POST\r\n":"",n+(n!=0),c->persistent?"keep-alive":"close");
    if(head<0 || head>=512) {c->state=GONE;return;}
    c->size=(size_t)head;
    if(n) {
        memcpy(c->reply+head,body,n);
        c->size+=n;
        c->reply[c->size++]='\n';
    }
    c->state=SENDING;
    c->deadline=comb_mono()+15000;
    flush(c);
}
void comb_net_release(int32_t i) {
    comb_provider_cancel(i);
    struct client *c=get(i);
    if(!c) return;
    if(c->state==SENT && c->rejected_length && shutdown(c->fd,SHUT_WR)==0) {
        /* Allow the peer to receive the 413 while its writer is still active. Never read more body bytes. */
        int64_t now=comb_mono();
        expire(now,GRACE_CAP-1);
        retired[retiring_count++]=(struct retiring){c->fd,now+GRACE_MS};
        c->fd=-1;
    }
    if(c->state==SENT && c->persistent) reset(c);
    else destroy(i);
}
