#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "blood.h"
#define N 400
#define T 8
static uint64_t offsets[T+1], posts[T*N], query[T], out[N], scratch[2*N+2*T+1], matrix[T][N];
typedef struct {uint64_t id,score;} Row;
static int cmp(const void*a,const void*b){const Row*x=a,*y=b;return x->score!=y->score?(x->score<y->score?1:-1):(x->id>y->id)-(x->id<y->id);}
static uint64_t rnd(void){static uint64_t x=1234567;x^=x<<13;x^=x>>7;x^=x<<17;return x;}
int main(void){
 for(int test=0;test<10000;test++){
  size_t n=1+rnd()%N, ql=rnd()%9, limit=rnd()%(n+3), np=0; offsets[0]=0;
  for(size_t t=0;t<T;t++){int mode=rnd()%4; for(size_t i=0;i<n;i++){matrix[t][i]=mode==0 || (mode==1 ? rnd()%4!=0 : rnd()%17==0);if(matrix[t][i])posts[np++]=i;}offsets[t+1]=np;}
  for(size_t q=0;q<ql;q++)query[q]=rnd()%T;
  Row rank[N];size_t nr=0;for(size_t i=0;i<n;i++){uint64_t score=0;for(size_t q=0;q<ql;q++)score+=matrix[query[q]][i];if(score)rank[nr++]=(Row){i,score};}
  qsort(rank,nr,sizeof(*rank),cmp);int expected;if(!nr)expected=-1;else if(!limit)expected=0;else if(nr>limit && rank[limit-1].score==rank[limit].score)expected=-2;else expected=(int)(nr<limit?nr:limit);
  int got=select_rows(offsets,T+1,posts,np,query,ql,n,limit,out,N,scratch,2*N+2*T+1);
  if(got!=expected){fprintf(stderr,"case %d n=%zu ql=%zu limit=%zu got=%d expected=%d\n",test,n,ql,limit,got,expected);return 1;}
  for(int j=0;j<got;j++)if(out[j]!=rank[j].id){fprintf(stderr,"case %d row %d mismatch\n",test,j);return 1;}
 }
 puts("10000 randomized cases passed");return 0;
}
