/*
  케어리스트 게시판 설정 파일
  ------------------------------------------------------------
  지금은 mode: 'json' — ./posts.json 파일의 글을 보여줍니다.

  나중에 무료 Supabase 프로젝트를 연결할 때는 아래 3곳만 바꾸면 됩니다.
  1) mode: 'supabase'
  2) supabaseUrl: 'https://<프로젝트>.supabase.co'
  3) supabaseAnonKey: '<anon public key>'
  (storageBucket 이름은 Supabase Storage 버킷 이름과 같게 맞춰주세요. 기본값 'post-images')
  SQL 스키마는 /workspace/work/supabase-schema.sql 참고.
*/
window.CARELIST_BOARD_CONFIG = {
  mode: 'json',
  supabaseUrl: '',
  supabaseAnonKey: '',
  storageBucket: 'post-images'
};
