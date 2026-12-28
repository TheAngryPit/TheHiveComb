#include <unicode/uchar.h>
#include <unicode/ustring.h>
#include <unicode/utf16.h>
#include <stdint.h>
int32_t comb_unicode_alpha(uint32_t c) { return u_hasBinaryProperty((UChar32)c, UCHAR_ALPHABETIC); }
int32_t comb_unicode_lower(uint32_t c) { return u_hasBinaryProperty((UChar32)c, UCHAR_LOWERCASE); }
int32_t comb_unicode_upper(uint32_t c) { return u_hasBinaryProperty((UChar32)c, UCHAR_UPPERCASE); }
int32_t comb_unicode_numeric(uint32_t c) { return u_charType((UChar32)c) == U_DECIMAL_DIGIT_NUMBER || u_charType((UChar32)c) == U_LETTER_NUMBER || u_charType((UChar32)c) == U_OTHER_NUMBER; }
int32_t comb_unicode_alnum(uint32_t c) { return comb_unicode_alpha(c) || comb_unicode_numeric(c); }
uint32_t comb_unicode_lower_at(uint32_t c, uint32_t wanted) {
  UChar in[2], out[8]; int32_t n=0; U16_APPEND_UNSAFE(in,n,(UChar32)c); UErrorCode err=U_ZERO_ERROR;
  int32_t len=u_strToLower(out,8,in,n,"",&err); if (U_FAILURE(err)) return UINT32_MAX;
  int32_t i=0; uint32_t j=0; while(i<len) { UChar32 x; U16_NEXT(out,i,len,x); if (j++==wanted) return (uint32_t)x; } return 0;
}
#include <unicode/unorm2.h>
#include <unicode/uscript.h>
#include <unicode/ucol.h>
#include <pthread.h>
#include <stdlib.h>
#include <limits.h>
int32_t comb_unicode_letter(uint32_t c) { int8_t t=u_charType((UChar32)c); return t>=U_UPPERCASE_LETTER && t<=U_OTHER_LETTER; }
int32_t comb_unicode_letter_number(uint32_t c) { int8_t t=u_charType((UChar32)c); return (t>=U_UPPERCASE_LETTER && t<=U_OTHER_LETTER) || comb_unicode_numeric(c); }
int32_t comb_unicode_latin(uint32_t c) { UErrorCode e=U_ZERO_ERROR; return uscript_getScript((UChar32)c,&e)==USCRIPT_LATIN && U_SUCCESS(e); }
int32_t comb_unicode_mark(uint32_t c) { int8_t t=u_charType((UChar32)c); return t==U_NON_SPACING_MARK || t==U_ENCLOSING_MARK || t==U_COMBINING_SPACING_MARK; }
int64_t comb_unicode_transform(const uint8_t *input, size_t n, uint8_t *out, size_t cap, int32_t mode) {
  if(n>INT32_MAX || cap>INT32_MAX) return -1;
  UErrorCode e=U_ZERO_ERROR; int32_t srcn=0;
  u_strFromUTF8(NULL,0,&srcn,(const char*)input,(int32_t)n,&e);
  if(e!=U_BUFFER_OVERFLOW_ERROR && U_FAILURE(e)) return -1;
  e=U_ZERO_ERROR; UChar *src=malloc(((size_t)srcn+1)*sizeof(UChar)); if(!src) return -1;
  u_strFromUTF8(src,srcn+1,NULL,(const char*)input,(int32_t)n,&e); if(U_FAILURE(e)){free(src);return -1;}
  int32_t dstn=0; const UNormalizer2 *normal=NULL;
  if(mode==0) { e=U_ZERO_ERROR; dstn=u_strToLower(NULL,0,src,srcn,"",&e); }
  else { e=U_ZERO_ERROR; normal=mode==1?unorm2_getNFCInstance(&e):mode==2?unorm2_getNFKCInstance(&e):unorm2_getNFDInstance(&e); if(U_SUCCESS(e))dstn=unorm2_normalize(normal,src,srcn,NULL,0,&e); }
  if(e!=U_BUFFER_OVERFLOW_ERROR && U_FAILURE(e)){free(src);return -1;}
  e=U_ZERO_ERROR; UChar *dst=malloc(((size_t)dstn+1)*sizeof(UChar)); if(!dst){free(src);return -1;}
  if(mode==0)u_strToLower(dst,dstn+1,src,srcn,"",&e);else unorm2_normalize(normal,src,srcn,dst,dstn+1,&e);
  free(src); if(U_FAILURE(e)){free(dst);return -1;}
  int32_t written=0; u_strToUTF8((char*)out,(int32_t)cap,&written,dst,dstn,&e); free(dst);
  return (e==U_BUFFER_OVERFLOW_ERROR && cap==0) || U_SUCCESS(e) ? written : -1;
}
#include <unicode/uregex.h>
#include <string.h>
static UChar *comb_to_utf16(const uint8_t *input, size_t n, int32_t *len, UErrorCode *e) {
  if(n>INT32_MAX){*e=U_INDEX_OUTOFBOUNDS_ERROR;return NULL;}
  *e=U_ZERO_ERROR;u_strFromUTF8(NULL,0,len,(const char*)input,(int32_t)n,e);
  if(*e!=U_BUFFER_OVERFLOW_ERROR && U_FAILURE(*e))return NULL;
  *e=U_ZERO_ERROR; UChar *v=malloc(((size_t)*len+1)*sizeof(UChar)); if(!v){*e=U_MEMORY_ALLOCATION_ERROR;return NULL;}
  u_strFromUTF8(v,*len+1,NULL,(const char*)input,(int32_t)n,e);if(U_FAILURE(*e)){free(v);return NULL;}return v;
}
int64_t comb_unicode_regex_replace(const uint8_t *text,size_t tn,const uint8_t *pattern,size_t pn,uint8_t *output,size_t cap,int32_t space,int32_t first) {
  if(cap>INT32_MAX)return -1;
  UErrorCode e=U_ZERO_ERROR;int32_t nl=0,pl=0;UChar *src=comb_to_utf16(text,tn,&nl,&e);if(!src)return -1;
  UChar *pat=comb_to_utf16(pattern,pn,&pl,&e);if(!pat){free(src);return -1;}
  URegularExpression *re=uregex_open(pat,pl,0,NULL,&e);free(pat);if(U_FAILURE(e)){free(src);return -1;}
  uregex_setText(re,src,nl,&e);UChar replacement[1]={32};int32_t replacement_len=space?1:0;int32_t need=first?uregex_replaceFirst(re,replacement,replacement_len,NULL,0,&e):uregex_replaceAll(re,replacement,replacement_len,NULL,0,&e);
  if(e!=U_BUFFER_OVERFLOW_ERROR && U_FAILURE(e)){uregex_close(re);free(src);return -1;}
  e=U_ZERO_ERROR;UChar *buf=malloc(((size_t)need+1)*sizeof(UChar));if(!buf){uregex_close(re);free(src);return -1;}
  if(first)uregex_replaceFirst(re,replacement,replacement_len,buf,need+1,&e);else uregex_replaceAll(re,replacement,replacement_len,buf,need+1,&e);uregex_close(re);free(src);
  if(U_FAILURE(e)){free(buf);return -1;}
  int32_t written=0;u_strToUTF8((char*)output,(int32_t)cap,&written,buf,need,&e);free(buf);
  return (e==U_BUFFER_OVERFLOW_ERROR && cap==0)||U_SUCCESS(e)?written:-1;
}
int32_t comb_unicode_regex_matches(const uint8_t *text,size_t tn,const uint8_t *pattern,size_t pn) {
  UErrorCode e=U_ZERO_ERROR;int32_t nl=0,pl=0;UChar *src=comb_to_utf16(text,tn,&nl,&e);if(!src)return -1;
  UChar *pat=comb_to_utf16(pattern,pn,&pl,&e);if(!pat){free(src);return -1;}
  URegularExpression *re=uregex_open(pat,pl,0,NULL,&e);free(pat);if(U_FAILURE(e)){free(src);return -1;}
  uregex_setText(re,src,nl,&e);int32_t result=uregex_matches(re,0,&e);uregex_close(re);free(src);return U_FAILURE(e)?-1:result;
}
int32_t comb_unicode_space(uint32_t c) { return c==0xFEFF || (c!=0x85 && u_isUWhiteSpace((UChar32)c)); }
uint64_t comb_unicode_collator_open(void) {
  UErrorCode e=U_ZERO_ERROR; const char *env=getenv("LC_ALL"); if(!env || !*env)env=getenv("LC_MESSAGES");if(!env || !*env)env=getenv("LANG");
  char locale[128]="en_US";if(env && *env && strcmp(env,"C")!=0 && strncmp(env,"C.",2)!=0 && strcmp(env,"POSIX")!=0){size_t n=strcspn(env,".@");if(n>0 && n<sizeof(locale)){memcpy(locale,env,n);locale[n]=0;}}
  UCollator *c=ucol_open(locale,&e);return U_FAILURE(e)?0:(uint64_t)(uintptr_t)c;
}
void comb_unicode_collator_close(uint64_t handle) {if(handle)ucol_close((UCollator*)(uintptr_t)handle);}
int64_t comb_unicode_sort_key(uint64_t handle,const uint8_t *text,size_t tn,uint8_t *output,size_t cap) {
  if(!handle || cap>INT32_MAX)return -1;UErrorCode e=U_ZERO_ERROR;int32_t len=0;UChar *src=comb_to_utf16(text,tn,&len,&e);if(!src)return -1;
  int32_t n=ucol_getSortKey((UCollator*)(uintptr_t)handle,src,len,output,(int32_t)cap);free(src);return n>0?n:-1;
}

static UCollator *ordering;
static void close_ordering(void) {
  if(ordering)ucol_close(ordering);
  ordering=NULL;
}
static pthread_once_t ordering_once=PTHREAD_ONCE_INIT;
static void open_ordering(void) {
  ordering=(UCollator *)(uintptr_t)comb_unicode_collator_open();
  if(ordering && atexit(close_ordering)) close_ordering();
}
int32_t cv_collate(const uint8_t *a,size_t an,const uint8_t *b,size_t bn) {
  if(an>INT32_MAX||bn>INT32_MAX)return 0;
  if(pthread_once(&ordering_once,open_ordering) || !ordering)return 0;
  UErrorCode err=U_ZERO_ERROR;
  UCollationResult r=ucol_strcollUTF8(ordering,(const char*)a,(int32_t)an,(const char*)b,(int32_t)bn,&err);
  return U_FAILURE(err)?0:(int32_t)r;
}
