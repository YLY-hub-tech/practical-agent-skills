"""Offline checks for comment exports. All records are synthetic."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import douyin_comments as dc

class CommentsTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.run_dir = Path(temp.name)
        self.raw = self.run_dir / 'raw'
        self.raw.mkdir()
        self.row = {'cid':'1','text':'example','likes_text':'2','replies':[{'cid':'2','text':'reply'}]}

    def capture(self, rows, **kwargs):
        data = dict(schema='dyc-dom-v1',video_id='123',comments=rows,has_more=False,unexpanded=[])
        data.update(kwargs)
        path = self.raw / ('dom_%06d.json' % len(list(self.raw.iterdir())))
        path.write_text(json.dumps(data),encoding='utf8')

    def export(self,scope='bottom',count='2'):
        return dc.export(self.run_dir,self.run_dir,'123',scope,'test',count)

    def test_overlap_and_expansion(self):
        self.capture([self.row],unexpanded=[{'parent_cid':'1'}])
        self.capture([self.row])
        a=self.export()
        self.assertEqual((a['top_count'],a['reply_count'],a['scope_status']),(1,1,'visible_bottom'))
        self.assertEqual((a['page_count_difference'],a['completeness']),(0,'unverified'))
        self.assertEqual(json.loads((self.run_dir/'comments_replies.json').read_text('utf8'))[0]['parent_cid'],'1')
        with self.assertRaises(ValueError): self.export()

    def test_pending_survives_scroll(self):
        self.capture([self.row],unexpanded=[{'parent_cid':'1'},{'parent_cid':''}])
        self.capture([dict(cid='3',text='other')])
        a=self.export(count='1.2万')
        self.assertEqual((a['scope_status'],a['unexpanded_controls'],a['unattributed_control_observations'],a['page_count_difference']),('partial',1,1,11997))

    def test_pagination(self):
        self.capture([self.row],has_more=True,next_offset=1)
        self.capture([dict(cid='3',text='example')],offset=1)
        self.assertEqual(self.export()['scope_status'],'visible_bottom')

    def test_truncated_slice(self):
        self.capture([self.row],has_more=True,next_offset=1)
        self.assertEqual(self.export()['scope_status'],'partial')

    def test_empty(self):
        self.capture([])
        with self.assertRaises(ValueError): self.export()

    def test_wrong_video(self):
        self.capture([self.row],video_id='321')
        with self.assertRaises(ValueError): self.export()

    def test_parent_conflict(self):
        self.capture([self.row,dict(self.row,cid='3')])
        with self.assertRaises(ValueError): self.export()

    def test_no_ids(self):
        self.capture([{'text':'test'}, {'text':'test'}])
        a=self.export('limit',None)
        self.assertEqual((a['synthetic_id_count'],a['scope_status'],a['page_count_difference']),(1,'partial',None))

    def test_image_and_unreadable_ids(self):
        self.capture([dict(cid='124',text='[image]',media='image_only')],skipped=['123','124','123'])
        a=self.export()
        self.assertEqual((a['image_only_count'],a['total_count'],a['unreadable_id_count']),(1,1,1))
        self.assertEqual(a['scope_status'],'partial')

    def test_media_updates(self):
        a=dict(cid='3',media='image_placeholder',text='placeholder')
        self.capture([a,dict(a,cid='4'),self.row])
        self.capture([dict(a,media='image_only',text='picture')])
        self.capture([a])
        s=self.export(count='6')
        self.assertEqual((s['total_count'],s['text_count'],s['image_only_count'],s['image_placeholder_count']),(4,2,1,1))
        self.assertEqual((s['scope_status'],s['text_difference'],s['observed_id_count']),('partial',4,4))

    def test_numbered_controls(self):
        self.capture([self.row],unexpanded=[dict(parent_cid='1',text='展开 2 条回复')])
        self.capture([self.row],unexpanded=[dict(parent_cid='1',text='展开1条回复')])
        self.capture([dict(self.row,replies=[dict(cid='3',text='new')])])
        s=self.export()
        self.assertEqual((s['numbered_groups'],s['matched_groups'],s['scope_status']),(1,0,'partial'))
        g=json.loads((self.run_dir/'reply_audit.json').read_text('utf8'))[0]
        self.assertEqual((g['expected'],g['observed'],g['difference'],g['pending']),(3,2,1,False))

    def test_more_unknown(self):
        self.capture([self.row],unexpanded=[dict(parent_cid='1',text='展开更多')])
        self.assertEqual(self.export()['numbered_groups'],0)
        self.assertIsNone(json.loads((self.run_dir/'reply_audit.json').read_text('utf8'))[0]['difference'])

    def test_large_overlap(self):
        rows=[dict(cid=str(i),text='sample',replies=[dict(cid=f'{i}.{j}',text='reply') for j in range(2 if i<509 else 1)]) for i in range(552)]
        for n in range(0,552,20): self.capture(rows[n:n+25])
        a=self.export(count='1,613')
        self.assertEqual((a['top_count'],a['reply_count'],a['total_count'],a['page_count_difference']),(552,1061,1613,0))
        self.assertEqual(a['completeness'],'unverified')

if __name__=='__main__':
    unittest.main()
