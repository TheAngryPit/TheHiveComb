#if defined(NDEBUG)
#error Tests require active assertions
#endif
#include <assert.h>
#include "../src/transport.c"

int main(void) {
    assert(comb_net_start(0) > 0);
    int peers[3];
    for (int i=0;i<3;i++) {
        int fds[2];
        assert(!socketpair(AF_UNIX,SOCK_STREAM,0,fds));
        peers[i]=fds[1];
        clients[i]=calloc(1,sizeof *clients[i]);
        assert(clients[i]);
        clients[i]->fd=fds[0];
        clients[i]->persistent=i==2;
        clients[i]->state=REQUEST;
        if(i==1) {
            comb_net_defer(i);
        } else {
            comb_net_reply(i,200,(const uint8_t *)"{}",2);
            assert(clients[i]->state==SENT);
            char packet[512];
            ssize_t n=recv(peers[i],packet,sizeof(packet),0);
            assert(n>3 && memcmp(packet+n-3,"{}\n",3)==0);
        }
    }
    assert(!raise(SIGTERM));
    int completed=0, events=0;
    for(int id;(id=comb_net_event(5))>=0;) {
        if(++events>3 || (id&255)!=SENT) return 2;
        completed|=1<<(id>>8);
        comb_net_release(id>>8);
    }
    comb_net_stop();
    for(int i=0;i<3;i++) close(peers[i]);
    if(completed!=5 || events!=2) {
        fprintf(stderr,"Observed %d of 2 completed deliveries on shutdown.\n",events);
        return 1;
    }
    puts("Delivered both completed responses and excluded the outstanding provider request.");
    return 0;
}
