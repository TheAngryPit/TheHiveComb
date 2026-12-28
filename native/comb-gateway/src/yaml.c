#define _DEFAULT_SOURCE
#define _DARWIN_C_SOURCE
#include <yaml.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <limits.h>
#include <stdio.h>
typedef struct { uint8_t implicit, style, inline_key; int occurrence; } syntax;
typedef struct audit_node {
    int type,first,last,next,target,open;
    unsigned count,weight;
    size_t index, line;
    unsigned child_count;
    int mapping, in_key;
    char *anchor;
    size_t start,end;
} audit_node;
typedef struct { yaml_document_t doc; syntax *original; size_t count; audit_node *occ; int occ_count; uint8_t *source; size_t *offsets, chars; } document;
static void free_source(document *d) {free(d->source);free(d->offsets);}
static void free_nodes(audit_node *nodes,int count) {if(nodes){for(int i=1;i<=count;i++)free(nodes[i].anchor);free(nodes);}}
typedef struct { char *name; int node; } audit_anchor;
#define AUDIT_NODES 20000
#define AUDIT_ANCHORS 32768
static size_t anchor_slot(audit_anchor *table,const unsigned char *name) {
    uint64_t hash=UINT64_C(1469598103934665603);
    for(const unsigned char *p=name;*p;p++) {hash^=*p;hash*=UINT64_C(1099511628211);}
    size_t i=(size_t)(hash & (AUDIT_ANCHORS-1));
    for(size_t probes=0;probes<128;probes++) {
        if(!table[i].name || !strcmp(table[i].name,(const char*)name))return i;
        i=(i+1)&(AUDIT_ANCHORS-1);
    }
    return AUDIT_ANCHORS;
}
static void free_anchors(audit_anchor *table) {
    for(size_t i=0;i<AUDIT_ANCHORS;i++) {free(table[i].name);table[i].name=NULL;table[i].node=0;}
}
static unsigned alias_weight(audit_node *nodes,int node) {
    audit_node *p=&nodes[node];
    if(p->type==1)return 1;
    if(p->type==3) {
        audit_node *target=&nodes[p->target];
        unsigned n=target->count*target->weight;
        return n>100?101:n;
    }
    unsigned max=0;
    for(int child=p->first;child;child=nodes[child].next) {
        unsigned n=alias_weight(nodes,child);if(n>max)max=n;
    }
    return max;
}
typedef struct { unsigned char *data; size_t len,cap; } emit_buffer;
static int emit_write(void *ctx,unsigned char *data,size_t n) {
    emit_buffer *b=ctx;if(n>1048576-b->len)return 0;
    if(b->len+n>b->cap) {size_t cap=b->cap?b->cap:256;while(cap<b->len+n)cap*=2;unsigned char *p=realloc(b->data,cap);if(!p)return 0;b->data=p;b->cap=cap;}
    memcpy(b->data+b->len,data,n);b->len+=n;return 1;
}
static int reanchor(yaml_char_t **slot,int id) {
    char buf[40];snprintf(buf,sizeof buf,"comb_%d",id);char *name=strdup(buf);if(!name)return 0;
    free(*slot);*slot=(yaml_char_t*)name;return 1;
}
static int normalize_anchors(const uint8_t *input,size_t n,emit_buffer *out) {
    yaml_parser_t parser;yaml_emitter_t emitter;yaml_event_t ev;
    audit_anchor *anchors=calloc(AUDIT_ANCHORS,sizeof *anchors);if(!anchors)return 0;
    if(!yaml_parser_initialize(&parser)){free(anchors);return 0;}
    if(!yaml_emitter_initialize(&emitter)){yaml_parser_delete(&parser);free(anchors);return 0;}
    yaml_parser_set_input_string(&parser,input,n);yaml_emitter_set_output(&emitter,emit_write,out);
    int ok=1,done=0,id=0;
    while(!done) {
        if(!yaml_parser_parse(&parser,&ev)){ok=0;break;}
        yaml_event_type_t t=ev.type;yaml_char_t **anchor=NULL;
        if(t==YAML_SCALAR_EVENT){id++;anchor=&ev.data.scalar.anchor;}
        else if(t==YAML_SEQUENCE_START_EVENT){id++;anchor=&ev.data.sequence_start.anchor;}
        else if(t==YAML_MAPPING_START_EVENT){id++;anchor=&ev.data.mapping_start.anchor;}
        else if(t==YAML_ALIAS_EVENT)anchor=&ev.data.alias.anchor;
        if(anchor && *anchor) {
            size_t at=anchor_slot(anchors,*anchor);
            if(at==AUDIT_ANCHORS){yaml_event_delete(&ev);ok=0;break;}
            if(t==YAML_ALIAS_EVENT) {
                if(!anchors[at].node || !reanchor(anchor,anchors[at].node)){yaml_event_delete(&ev);ok=0;break;}
            } else {
                if(!anchors[at].name)anchors[at].name=strdup((const char*)*anchor);
                if(!anchors[at].name){yaml_event_delete(&ev);ok=0;break;}
                anchors[at].node=id;
                if(!reanchor(anchor,id)){yaml_event_delete(&ev);ok=0;break;}
            }
        }
        done=t==YAML_STREAM_END_EVENT;
        if(!yaml_emitter_emit(&emitter,&ev)){ok=0;break;}
    }
    yaml_emitter_delete(&emitter);yaml_parser_delete(&parser);free_anchors(anchors);free(anchors);return ok;
}
uint64_t cm_yaml_open(const uint8_t *input,size_t n) {
    yaml_parser_t parser; yaml_event_t event; yaml_document_t extra;
    document *d=calloc(1,sizeof *d); if(!d)return 0;
    if(!yaml_parser_initialize(&parser)){free(d);return 0;}
    yaml_parser_set_input_string(&parser,input,n);
    size_t cap=128;d->original=calloc(cap,sizeof *d->original);if(!d->original){yaml_parser_delete(&parser);free(d);return 0;}
    audit_node *nodes=calloc(AUDIT_NODES+1,sizeof *nodes);
    audit_anchor *anchors=calloc(AUDIT_ANCHORS,sizeof *anchors);
    if(!nodes || !anchors){free(nodes);free(anchors);yaml_parser_delete(&parser);free(d->original);free(d);return 0;}
    int done=0,ok=1,depth=0,documents=0,shadowed=0,stack[65]={0},node_count=0; size_t events=0;
    while(!done) {
        if(!yaml_parser_parse(&parser,&event)){ok=0;break;}
        yaml_event_type_t t=event.type;
        if(++events>AUDIT_NODES) {yaml_event_delete(&event);ok=0;break;}
        if(t==YAML_DOCUMENT_START_EVENT && ++documents>1){yaml_event_delete(&event);ok=0;break;}
        if(t==YAML_SEQUENCE_END_EVENT || t==YAML_MAPPING_END_EVENT) {
            if(depth<=0){yaml_event_delete(&event);ok=0;break;}
            audit_node *start=&nodes[stack[--depth]];
            start->open=0;start->end=event.end_mark.index;
            d->original[start->index].inline_key=start->line==event.end_mark.line;
        }
        if(t==YAML_SCALAR_EVENT || t==YAML_SEQUENCE_START_EVENT || t==YAML_MAPPING_START_EVENT || t==YAML_ALIAS_EVENT) {
            int id=++node_count;
            audit_node *item=&nodes[id];
            item->type=t==YAML_SCALAR_EVENT?1:t==YAML_ALIAS_EVENT?3:2;
            item->start=event.start_mark.index;item->end=event.end_mark.index;
            item->count=1;
            int key_slot=0,inside_key=0;
            if(depth) {
                audit_node *parent=&nodes[stack[depth-1]];
                key_slot=parent->mapping && parent->child_count%2==0;
                parent->child_count++;
                inside_key=parent->in_key;
                if(parent->last)nodes[parent->last].next=id;else parent->first=id;
                parent->last=id;
            }
            const unsigned char *anchor=t==YAML_SCALAR_EVENT?event.data.scalar.anchor:
                t==YAML_SEQUENCE_START_EVENT?event.data.sequence_start.anchor:
                t==YAML_MAPPING_START_EVENT?event.data.mapping_start.anchor:event.data.alias.anchor;
            if(inside_key && (
                (t==YAML_SEQUENCE_START_EVENT && event.data.sequence_start.tag) ||
                (t==YAML_MAPPING_START_EVENT && event.data.mapping_start.tag))) {
                yaml_event_delete(&event);ok=0;break;
            }
            if(anchor) {item->anchor=strdup((const char*)anchor);if(!item->anchor){yaml_event_delete(&event);ok=0;break;}}
            if(t==YAML_ALIAS_EVENT) {
                size_t at=anchor_slot(anchors,anchor);if(at==AUDIT_ANCHORS){yaml_event_delete(&event);ok=0;break;}
                int target=anchors[at].node;
                if(!target || nodes[target].open){yaml_event_delete(&event);ok=0;break;}
                item->target=target;
                audit_node *source=&nodes[target];source->count++;
                if(!source->weight)source->weight=alias_weight(nodes,target);
                if(source->weight && source->count>100/source->weight){yaml_event_delete(&event);ok=0;break;}
            } else {
                if(d->count>=10000){yaml_event_delete(&event);ok=0;break;}
                if(d->count==cap){size_t next=cap*2;syntax *p=realloc(d->original,next*sizeof *p);if(!p){yaml_event_delete(&event);ok=0;break;}d->original=p;cap=next;}
                item->index=d->count++;
                item->line=event.start_mark.line;
                item->in_key=inside_key || key_slot;
                item->mapping=t==YAML_MAPPING_START_EVENT;
                syntax *meta=&d->original[item->index];
                *meta=(syntax){0};
                meta->occurrence=id;
                if(t==YAML_SCALAR_EVENT) {
                    meta->implicit=event.data.scalar.plain_implicit||event.data.scalar.quoted_implicit;
                    meta->style=(uint8_t)event.data.scalar.style;
                }
                if(anchor) {
                    size_t at=anchor_slot(anchors,anchor);
                    if(at==AUDIT_ANCHORS){yaml_event_delete(&event);ok=0;break;}
                    if(anchors[at].name)shadowed=1;
                    if(!anchors[at].name)anchors[at].name=strdup((const char*)anchor);
                    if(!anchors[at].name){yaml_event_delete(&event);ok=0;break;}
                    anchors[at].node=id;
                }
                if(t==YAML_SEQUENCE_START_EVENT || t==YAML_MAPPING_START_EVENT) {
                    if(depth>=65){yaml_event_delete(&event);ok=0;break;}
                    item->open=1;stack[depth++]=id;
                }
            }
        }
        done=t==YAML_STREAM_END_EVENT;yaml_event_delete(&event);
    }
    free_anchors(anchors);free(anchors);
    d->occ=nodes;d->occ_count=node_count;
    yaml_parser_delete(&parser);
    if(!ok){free_nodes(d->occ,d->occ_count);free(d->original);free(d);return 0;}
    if(n==SIZE_MAX || n+1>SIZE_MAX/sizeof(size_t)){free_nodes(d->occ,d->occ_count);free(d->original);free(d);return 0;}
    d->source=malloc(n?n:1);d->offsets=malloc((n+1)*sizeof(size_t));
    if(!d->source || !d->offsets){free_source(d);free_nodes(d->occ,d->occ_count);free(d->original);free(d);return 0;}
    memcpy(d->source,input,n);
    for(size_t i=0;i<n;i++)if((input[i]&0xc0)!=0x80)d->offsets[d->chars++]=i;
    d->offsets[d->chars]=n;
    if(!yaml_parser_initialize(&parser)){free_source(d);free_nodes(d->occ,d->occ_count);free(d->original);free(d);return 0;}
    emit_buffer normalized={0};
    if(shadowed && !normalize_anchors(input,n,&normalized)){yaml_parser_delete(&parser);free(normalized.data);free_source(d);free_nodes(d->occ,d->occ_count);free(d->original);free(d);return 0;}
    yaml_parser_set_input_string(&parser,shadowed?normalized.data:input,shadowed?normalized.len:n);
    if(!yaml_parser_load(&parser,&d->doc)){yaml_parser_delete(&parser);free(normalized.data);free_source(d);free_nodes(d->occ,d->occ_count);free(d->original);free(d);return 0;}
    if(!yaml_parser_load(&parser,&extra)){yaml_document_delete(&d->doc);yaml_parser_delete(&parser);free(normalized.data);free_source(d);free_nodes(d->occ,d->occ_count);free(d->original);free(d);return 0;}
    int multi=yaml_document_get_root_node(&extra)!=NULL;
    yaml_document_delete(&extra);yaml_parser_delete(&parser);free(normalized.data);
    if(multi || (size_t)(d->doc.nodes.top-d->doc.nodes.start)!=d->count){yaml_document_delete(&d->doc);free_source(d);free_nodes(d->occ,d->occ_count);free(d->original);free(d);return 0;}
    return (uint64_t)(uintptr_t)d;
}
void cm_yaml_close(uint64_t doc){if(doc){document *d=(document *)(uintptr_t)doc;yaml_document_delete(&d->doc);free_source(d);free_nodes(d->occ,d->occ_count);free(d->original);free(d);}}
int32_t cm_yaml_implicit(uint64_t doc,int32_t id){document *d=(document *)(uintptr_t)doc;return d && id>0 && (size_t)id<=d->count ? d->original[id-1].implicit : 0;}
static yaml_node_t *node(uint64_t d,int32_t id){return d && id>0?yaml_document_get_node(&((document *)(uintptr_t)d)->doc,id):NULL;}
static audit_node *occurrence(document *d,int id) {return d && id>0 && id<=d->occ_count?&d->occ[id]:NULL;}
int32_t cm_yaml_next_key(uint64_t doc,int32_t id,int32_t previous) {
    document *d=(document *)(uintptr_t)doc;
    if(!d || id<=0 || (size_t)id>d->count)return 0;
    if(previous==0) {
        audit_node *map=occurrence(d,d->original[id-1].occurrence);
        return map && map->mapping?map->first:0;
    }
    audit_node *key=occurrence(d,previous);
    audit_node *value=key?occurrence(d,key->next):NULL;
    return value?value->next:0;
}
int32_t cm_yaml_occ_child(uint64_t doc,int32_t id,int32_t index) {
    document *d=(document *)(uintptr_t)doc;audit_node *p=occurrence(d,id);
    if(!p || index<0 || p->type!=2)return 0;
    int child=p->first;for(int i=0;child && i<index;i++)child=d->occ[child].next;
    return child;
}
int32_t cm_yaml_occ_node(uint64_t doc,int32_t id) {
    document *d=(document *)(uintptr_t)doc;audit_node *p=occurrence(d,id);
    if(!p)return 0;if(p->type==3)p=occurrence(d,p->target);
    return p?(int32_t)p->index+1:0;
}
int32_t cm_yaml_occ_gap(uint64_t doc,int32_t left,int32_t left_end,int32_t right,int32_t right_end,uint8_t *out,size_t cap) {
    document *d=(document *)(uintptr_t)doc;audit_node *a=occurrence(d,left),*b=occurrence(d,right);
    if(!a || !b)return -1;
    size_t x=left_end?a->end:a->start,y=right_end?b->end:b->start;
    if(x>y || y>d->chars)return -1;
    size_t start=d->offsets[x],end=d->offsets[y],len=end-start;
    if(len>cap || len>INT32_MAX)return -1;
    memcpy(out,d->source+start,len);return (int32_t)len;
}
int32_t cm_yaml_occ_alias(uint64_t doc,int32_t id) {audit_node *p=occurrence((document *)(uintptr_t)doc,id);return p && p->type==3;}
int32_t cm_yaml_occ_anchor(uint64_t doc,int32_t id,uint8_t *out,size_t cap) {
    audit_node *p=occurrence((document *)(uintptr_t)doc,id);if(!p || !p->anchor)return 0;
    size_t n=strlen(p->anchor);if(n>cap || n>INT32_MAX)return -1;memcpy(out,p->anchor,n);return (int32_t)n;
}
int32_t cm_yaml_inline_key(uint64_t d,int32_t id) {
    document *v=(document *)(uintptr_t)d;
    return v && id>0 && (size_t)id<=v->count && v->original[id-1].inline_key;
}
int32_t cm_yaml_root(uint64_t d){if(!d)return 0; document *v=(document *)(uintptr_t)d;yaml_node_t *n=yaml_document_get_root_node(&v->doc);return n?(int32_t)(n-v->doc.nodes.start)+1:0;}
int32_t cm_yaml_kind(uint64_t d,int32_t id){yaml_node_t *n=node(d,id);return n?(int32_t)n->type:0;}
int32_t cm_yaml_style(uint64_t doc,int32_t id){
    document *d=(document *)(uintptr_t)doc;
    return d && id>0 && (size_t)id<=d->count ? d->original[id-1].style : 0;
}
int32_t cm_yaml_scalar(uint64_t d,int32_t id,uint8_t *out,size_t cap){yaml_node_t *n=node(d,id);if(!n||n->type!=YAML_SCALAR_NODE||n->data.scalar.length>cap||n->data.scalar.length>INT32_MAX)return -1;memcpy(out,n->data.scalar.value,n->data.scalar.length);return (int32_t)n->data.scalar.length;}
int32_t cm_yaml_tag(uint64_t d,int32_t id,uint8_t *out,size_t cap){yaml_node_t *n=node(d,id);if(!n||!n->tag)return -1;size_t len=strlen((const char*)n->tag);if(len>cap||len>INT32_MAX)return -1;memcpy(out,n->tag,len);return (int32_t)len;}
int32_t cm_yaml_count(uint64_t d,int32_t id){yaml_node_t *n=node(d,id);if(!n)return -1;if(n->type==YAML_SEQUENCE_NODE)return (int32_t)(n->data.sequence.items.top-n->data.sequence.items.start);if(n->type==YAML_MAPPING_NODE)return (int32_t)(n->data.mapping.pairs.top-n->data.mapping.pairs.start);return -1;}
int32_t cm_yaml_child(uint64_t d,int32_t id,int32_t i,int32_t value){yaml_node_t *n=node(d,id);if(!n||i<0)return 0;int32_t count=cm_yaml_count(d,id);if(i>=count)return 0;if(n->type==YAML_SEQUENCE_NODE)return n->data.sequence.items.start[i];if(n->type==YAML_MAPPING_NODE)return value?n->data.mapping.pairs.start[i].value:n->data.mapping.pairs.start[i].key;return 0;}

int32_t cm_yaml_scalar_len(uint64_t d,int32_t id){yaml_node_t *n=node(d,id);return n && n->type==YAML_SCALAR_NODE && n->data.scalar.length<=INT32_MAX?(int32_t)n->data.scalar.length:-1;}
