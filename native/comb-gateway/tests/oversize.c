#if defined(NDEBUG)
#error Tests require active assertions
#endif
#include <assert.h>
#include "../src/transport.c"

static void closed(int fd) {
    errno=0;
    assert(fcntl(fd,F_GETFD)<0 && errno==EBADF);
}
static int put(int peer[2]) {
    assert(!socketpair(AF_UNIX,SOCK_STREAM,0,peer));
    assert(!clients[0]);
    struct client *c=clients[0]=calloc(1,sizeof *c);
    assert(c);
    c->fd=peer[0];
    c->state=ADMIT;
    c->parser.flags=F_CONTENT_LENGTH;
    c->parser.content_length=BODY+1;
    comb_net_admit(0);
    assert(c->state==TOO_LARGE && c->rejected_length);
    assert(c->body==NULL && c->len==0);
    return c->fd;
}
static void reject(int peer[2]) {
    const int fd=put(peer);
    comb_net_reply(0,413,(const uint8_t *)"{}",2);
    assert(clients[0]->state==SENT);
    comb_net_release(0);
    assert(!clients[0]);
    assert(retiring_count>0 && retiring_count<=GRACE_CAP);
    assert(retired[retiring_count-1].fd==fd);
    char packet[512];
    ssize_t n=recv(peer[1],packet,sizeof(packet),0);
    assert(n>=16 && !memcmp(packet,"HTTP/1.1 413 ",13));
    assert(recv(peer[1],packet,sizeof(packet),0)==0);
    assert(fcntl(fd,F_GETFD)>=0);
}

static void crowded_listener(int port) {
    int peers[GRACE_CAP][2];
    for(int i=0;i<GRACE_CAP;i++) {
        reject(peers[i]);
        retired[i].until=INT64_MAX;
    }
    int idle[2];
    assert(!socketpair(AF_UNIX,SOCK_STREAM,0,idle));
    const int active=CAP-GRACE_CAP;
    for(int i=0;i<active;i++) {
        clients[i]=calloc(1,sizeof *clients[i]);
        assert(clients[i]);
        clients[i]->fd=dup(idle[0]);
        assert(clients[i]->fd>=0);
        reset(clients[i]);
    }
    const int pending=socket(AF_INET,SOCK_STREAM,0);
    assert(pending>=0);
    struct sockaddr_in addr={.sin_family=AF_INET,.sin_port=htons((unsigned short)port),
        .sin_addr={.s_addr=htonl(INADDR_LOOPBACK)}};
    assert(!connect(pending,(struct sockaddr *)&addr,sizeof(addr)));
    assert(comb_net_event(0)==0);
    assert(retiring_count==GRACE_CAP-1 && retired[0].fd==peers[1][0]);
    assert(clients[active] && !clients[active+1]);
    int count=retiring_count;
    for(int i=0;i<CAP;i++) if(clients[i]) count++;
    assert(count==CAP);
    uint8_t bytes[128];
    const char request[]="POST /mcp HTTP/1.1\r\nHost: localhost\r\nContent-Length: 0\r\n\r\n";
    assert(send(pending,request,sizeof(request)-1,0)==(ssize_t)sizeof(request)-1);
    int ev=comb_net_event(100);
    assert((ev&255)==ADMIT && (ev>>8)==active);
    assert(comb_net_header(active,HOST,bytes,sizeof(bytes))==9 && !memcmp(bytes,"localhost",9));
    for(int i=0;i<=active;i++) destroy(i);
    close(pending);
    close(idle[0]);
    close(idle[1]);
    expire(0,0);
    for(int i=0;i<GRACE_CAP;i++)close(peers[i][1]);
}

static void scheduled_expiry(void) {
    int peer[2];
    reject(peer);
    const int fd=peer[0];
    const int64_t start=comb_mono();
    int waits=0;
    while(retiring_count && waits<4) {
        assert(comb_net_event(waits?0:250)==0);
        waits++;
    }
    assert(!retiring_count);
    closed(fd);
    close(peer[1]);
    printf("Idle retirement in %lld ms after %d event polls.\n",(long long)(comb_mono()-start),waits);
}

int main(void) {
    const int port=comb_net_start(0);
    assert(port>0);
    int aborted[2];
    int fd=put(aborted);
    close(aborted[1]);
    comb_net_reply(0,413,(const uint8_t *)"{}",2);
    assert(clients[0]->state==GONE);
    comb_net_release(0);
    assert(!clients[0] && retiring_count==0);
    closed(fd);

    int peers[GRACE_CAP+1][2];
    for(int i=0;i<GRACE_CAP+1;i++) {
        reject(peers[i]);
        retired[retiring_count-1].until=INT64_MAX;
    }
    assert(retiring_count==GRACE_CAP);
    closed(peers[0][0]);
    assert(retired[0].fd==peers[1][0]);
    retired[0].until=10;
    retired[1].until=11;
    expire(10,GRACE_CAP);
    assert(retiring_count==GRACE_CAP-1);
    closed(peers[1][0]);
    assert(retired[0].fd==peers[2][0]);
    expire(0,1);
    for(int i=0;i<GRACE_CAP;i++) {
        closed(peers[i][0]);
        close(peers[i][1]);
    }
    assert(retiring_count==1 && retired[0].fd==peers[GRACE_CAP][0]);
    retired[0].until=comb_mono()-1;
    assert(comb_net_event(0)==0 && !retiring_count);
    closed(peers[GRACE_CAP][0]);
    close(peers[GRACE_CAP][1]);

    crowded_listener(port);
    scheduled_expiry();
    int terminal[2];
    reject(terminal);
    comb_net_stop();
    assert(!retiring_count);
    closed(terminal[0]);
    close(terminal[1]);
    puts("Early disconnect, completed 413, FIFO, expiry, capacity and shutdown passed.");
}
