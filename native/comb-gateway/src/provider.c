#include <curl/curl.h>
#include <stdint.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { CLIENTS=128, SLOTS=128*64, MAX_RESPONSE=1024*1024 };
struct exchange {
    CURL *easy;
    struct curl_slist *headers;
    char *bytes;
    size_t size, capacity;
    int status, attached;
};
static struct exchange active[SLOTS];
static CURLM *multi;
static int running;

static size_t receive(char *chunk,size_t width,size_t count,void *context) {
    struct exchange *e=context;
    if (width && count>(MAX_RESPONSE-e->size)/width) return 0;
    size_t n=width*count;
    if (e->size+n>e->capacity) {
        size_t cap=e->capacity?e->capacity:4096;
        while (cap<e->size+n) cap*=2;
        char *next=realloc(e->bytes,cap);
        if (!next) return 0;
        e->bytes=next;
        e->capacity=cap;
    }
    if(n) memcpy(e->bytes+e->size,chunk,n);
    e->size+=n;
    return n;
}
static int add(struct exchange *e,const char *text) {
    struct curl_slist *next=curl_slist_append(e->headers,text);
    if(!next) return 0;
    e->headers=next;
    return 1;
}
void comb_provider_free(int32_t id) {
    if(id<0 || id>=SLOTS) return;
    struct exchange *e=&active[id];
    if(e->attached) {
        curl_multi_remove_handle(multi,e->easy);
        running--;
    }
    if(e->easy) curl_easy_cleanup(e->easy);
    curl_slist_free_all(e->headers);
    free(e->bytes);
    memset(e,0,sizeof *e);
}
void comb_provider_cancel(int32_t slot) {
    if(slot<0 || slot>=CLIENTS || !multi) return;
    for(int id=slot;id<SLOTS;id+=CLIENTS) if(active[id].easy) comb_provider_free(id);
}
void comb_provider_shutdown(void) {
    if(!multi) return;
    for(int id=0;id<SLOTS;id++) comb_provider_free(id);
    curl_multi_cleanup(multi);
    multi=NULL;
    curl_global_cleanup();
}
extern int32_t comb_hosted(void);
static int lab_endpoint(const char *url) {
    const char prefix[]="http://127.0.0.1:";
    if(strncmp(url,prefix,sizeof prefix-1)) return 0;
    const char *p=url+sizeof prefix-1;
    unsigned port=0;
    while (*p>='0' && *p<='9') {
        port=port*10+(unsigned)(*p++-'0');
        if(port>65535) return 0;
    }
    return port && *p=='/' && !strchr(p,'\\') && !strchr(p,'?') && !strchr(p,'#');
}
int32_t comb_provider_submit(int32_t id,const uint8_t *target,size_t tn,const uint8_t *key,size_t kn,const uint8_t *body,size_t n,int32_t ms) {
    if(running>=128 || id<0 || id>=SLOTS || active[id].easy || ms<1 || ms>7000 || tn>=4096 || kn>4096 || n>16*1024*1024) return -1;
    char url[4096];
    for(size_t j=0;j<tn;j++) if(target[j]<33 || target[j]>126) return -1;
    if(tn) memcpy(url,target,tn);
    url[tn]=0;
    if(!lab_endpoint(url) && !(comb_hosted() && !strcmp(url,"https://api.typesafe.ai/v1/systemone"))) return -1;
    for(size_t j=0;j<kn;j++) if(key[j]<33 || key[j]>126) return -1;
    if(!multi) {
        if(curl_global_init(CURL_GLOBAL_DEFAULT)) return -1;
        multi=curl_multi_init();
        if(!multi) {curl_global_cleanup();return -1;}
    }
    struct exchange *e=&active[id];
    e->easy=curl_easy_init();
    if(!e->easy) return -1;
    if(!add(e,"Accept: application/json") || !add(e,"Content-Type: application/json") || !add(e,"Expect:")) goto fail;
    if(kn) {
        char auth[4160];
        snprintf(auth,sizeof auth,"Authorization: Bearer %.*s",(int)kn,(const char*)key);
        if(!add(e,auth)) goto fail;
    }
#define OPTION(k,v) do { if(curl_easy_setopt(e->easy,k,v)!=CURLE_OK) goto fail; } while(0)
    OPTION(CURLOPT_PRIVATE,e);
    OPTION(CURLOPT_URL,url);
    OPTION(CURLOPT_PROXY,"");
    OPTION(CURLOPT_SSL_VERIFYPEER,1L);
    OPTION(CURLOPT_SSL_VERIFYHOST,2L);
    OPTION(CURLOPT_NOSIGNAL,1L);
    OPTION(CURLOPT_TIMEOUT_MS,(long)ms);
    OPTION(CURLOPT_FOLLOWLOCATION,0L);
    OPTION(CURLOPT_HTTPHEADER,e->headers);
    OPTION(CURLOPT_POSTFIELDSIZE,(long)n);
    OPTION(CURLOPT_COPYPOSTFIELDS,(const char *)body);
    OPTION(CURLOPT_WRITEFUNCTION,receive);
    OPTION(CURLOPT_WRITEDATA,e);
#undef OPTION
    if(curl_multi_add_handle(multi,e->easy)!=CURLM_OK) goto fail;
    e->attached=1;
    running++;
    return 0;
fail:
    comb_provider_free(id);
    return -1;
}
int comb_provider_ready(void) {
    if(!running) return -1;
    int now;
    if(curl_multi_perform(multi,&now)!=CURLM_OK) return -2;
    int pending;
    CURLMsg *message;
    while ((message=curl_multi_info_read(multi,&pending))) {
        if(message->msg!=CURLMSG_DONE) continue;
        char *ptr=NULL;
        if(curl_easy_getinfo(message->easy_handle,CURLINFO_PRIVATE,&ptr)!=CURLE_OK || !ptr) return -2;
        struct exchange *e=(struct exchange *)ptr;
        long status=0;
        curl_easy_getinfo(e->easy,CURLINFO_RESPONSE_CODE,&status);
        e->status=message->data.result==CURLE_OPERATION_TIMEDOUT?-2:
            message->data.result==CURLE_OK && status && status<3000?(int)status:-1;
        curl_multi_remove_handle(multi,e->easy);
        e->attached=0;
        running--;
        return (int)(e-active);
    }
    return -1;
}
int comb_provider_wait(struct pollfd *fds,int count,int timeout) {
    if(!running) return poll(fds,(nfds_t)count,timeout);
    struct curl_waitfd events[CLIENTS+1];
    if(count>CLIENTS+1) return -2;
    for(int i=0;i<count;i++) {
        events[i].fd=fds[i].fd;
        events[i].events=(fds[i].events&POLLIN?CURL_WAIT_POLLIN:0)|(fds[i].events&POLLOUT?CURL_WAIT_POLLOUT:0);
        events[i].revents=0;
    }
    int num;
    if(curl_multi_poll(multi,events,(unsigned)count,timeout,&num)!=CURLM_OK) return -2;
    return poll(fds,(nfds_t)count,0);
}
int32_t comb_provider_status(int32_t id) {
    return id>=0 && id<SLOTS?active[id].status:-1;
}
int32_t comb_provider_response(int32_t id,uint8_t *bytes,size_t cap) {
    if(id<0 || id>=SLOTS) return -1;
    struct exchange *e=&active[id];
    if(cap>=e->size && e->size) memcpy(bytes,e->bytes,e->size);
    return (int32_t)e->size;
}
