#include <openssl/ssl.h>
#include <openssl/quic.h>
#include <openssl/err.h>
#include <sys/socket.h>
#include <arpa/inet.h>
#include <unistd.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static int select_alpn(SSL *ssl,const unsigned char **out,unsigned char *outlen,const unsigned char *in,unsigned int inlen,void* arg){
  static const unsigned char h3[]={'h','3'};
  (void)ssl;(void)arg;
  for(unsigned i=0;i<inlen;){unsigned n=in[i++];if(n>inlen-i)break;if(n==2&&!memcmp(in+i,h3,2)){*out=h3;*outlen=2;return SSL_TLSEXT_ERR_OK;}i+=n;}
  return SSL_TLSEXT_ERR_ALERT_FATAL;
}
static void err(const char *s){fprintf(stderr,"%s\n",s);ERR_print_errors_fp(stderr);exit(2);}
static void send_bytes(SSL *s,const unsigned char *b,size_t n){size_t actual=0;if(SSL_write_ex(s,b,n,&actual)!=1||actual!=n)err("write");}
int main(int argc,char**argv){
  if(argc!=3)return 2;
  SSL_CTX *ctx=SSL_CTX_new(OSSL_QUIC_server_method());if(!ctx)err("ctx");
  SSL_CTX_set_alpn_select_cb(ctx,select_alpn,NULL);
  if(!SSL_CTX_use_certificate_chain_file(ctx,argv[1])||!SSL_CTX_use_PrivateKey_file(ctx,argv[2],SSL_FILETYPE_PEM))err("certificate");
  int fd=socket(AF_INET,SOCK_DGRAM,0); if(fd<0)err("socket");
  struct sockaddr_in addr={0};addr.sin_family=AF_INET;addr.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
  if(bind(fd,(struct sockaddr*)&addr,sizeof(addr)))err("bind");
  socklen_t n=sizeof(addr);if(getsockname(fd,(struct sockaddr*)&addr,&n))err("getsockname");
  SSL *l=SSL_new_listener(ctx,0);if(!l)err("listener");
  BIO *b=BIO_new_dgram(fd,BIO_CLOSE);if(!b)err("bio");
  SSL_set_bio(l,b,b);if(!SSL_listen(l))err("listen");
  printf("%u\n",ntohs(addr.sin_port));fflush(stdout);
  SSL *c=SSL_accept_connection(l,0);if(!c)err("accept");
  fprintf(stderr,"accepted\n");
  if(!SSL_set_default_stream_mode(c,SSL_DEFAULT_STREAM_MODE_NONE)||!SSL_set_incoming_stream_policy(c,SSL_INCOMING_STREAM_POLICY_ACCEPT,0))err("stream policy");
  SSL *ctrl=SSL_new_stream(c,SSL_STREAM_FLAG_UNI),*enc=SSL_new_stream(c,SSL_STREAM_FLAG_UNI),*dec=SSL_new_stream(c,SSL_STREAM_FLAG_UNI);
  if(!ctrl||!enc||!dec)err("uni streams");
  unsigned char ctrl_bytes[]={0,4,0},enc_bytes[]={2},dec_bytes[]={3};
  send_bytes(ctrl,ctrl_bytes,sizeof(ctrl_bytes));send_bytes(enc,enc_bytes,sizeof(enc_bytes));send_bytes(dec,dec_bytes,sizeof(dec_bytes));
  SSL *streams[16]={0},*request=NULL;int count=0;
  while(count<16){SSL *s=SSL_accept_stream(c,0);if(!s)err("accept stream");streams[count++]=s;fprintf(stderr,"accepted stream type %d\n",SSL_get_stream_type(s));if(SSL_get_stream_type(s)==SSL_STREAM_TYPE_BIDI){request=s;break;}}
  if(!request)err("request absent");
  unsigned char request_bytes[2048];size_t got=0;if(!SSL_read_ex(request,request_bytes,sizeof(request_bytes),&got)||!got||request_bytes[0]!=1)err("HEADERS absent");
  static const unsigned char response[]={1,3,0,0,0xd9,0,11,'{','"','h','3','"',':','t','r','u','e','}'};
  send_bytes(request,response,sizeof(response));if(!SSL_stream_conclude(request,0))err("conclude");
  for(int i=0;i<250;i++){SSL_handle_events(c);usleep(10000);}
  SSL_free(request);for(int i=0;i<count-1;i++)SSL_free(streams[i]);SSL_free(ctrl);SSL_free(enc);SSL_free(dec);SSL_free(c);SSL_free(l);SSL_CTX_free(ctx);return 0;
}
