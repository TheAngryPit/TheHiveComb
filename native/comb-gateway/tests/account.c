#include <sys/types.h>
#include <sys/resource.h>
#include <sys/wait.h>
#include <signal.h>
#include <stdio.h>
#include <errno.h>
#include <unistd.h>
#include <stdlib.h>

static volatile sig_atomic_t active;
static void terminate(int sig) {
    if (active > 0) kill(active,sig);
}
static double seconds(struct timeval t) {
    return (double)t.tv_sec+(double)t.tv_usec*1e-6;
}
int main(int argc,char **argv) {
    if (argc<2) return 2;
    struct sigaction action={0};
    sigemptyset(&action.sa_mask);
    action.sa_handler=terminate;
    if (sigaction(SIGTERM,&action,NULL) || sigaction(SIGINT,&action,NULL)) return 3;
    pid_t pid=fork();
    if (pid<0) return 4;
    if (!pid) {
        execv(argv[1],argv+1);
        _exit(127);
    }
    active=pid;
    int status;
    struct rusage usage;
    while (wait4(pid,&status,0,&usage)<0)
        if (errno!=EINTR) return 5;
    active=0;
#ifdef __APPLE__
    long kib=usage.ru_maxrss/1024;
#else
    long kib=usage.ru_maxrss;
#endif
    fprintf(stderr,"\nCOMB_TEST_RUSAGE {\"peak_kib\":%ld,\"user_s\":%.6f,\"system_s\":%.6f}\n",
            kib,seconds(usage.ru_utime),seconds(usage.ru_stime));
    return WIFEXITED(status)?WEXITSTATUS(status):6;
}
