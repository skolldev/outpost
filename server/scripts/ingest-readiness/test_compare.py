"""Tests for the arithmetic of compare.py: python3 -m unittest test_compare.py"""
import contextlib, io, unittest
import compare

ROWS = lambda r: r["rows"]


def run(rows, invalid=(), **facts):
    return {"rows": rows, "stored_per_s": rows, "invalid": list(invalid), **facts}


def rounds(*pairs, workload="burst-50-issues"):
    return {(n, version, workload, 0): run(rows) for n, pair in enumerate(pairs) for version, rows in zip(compare.VERSIONS, pair)}


class CompareTest(unittest.TestCase):
    def printed(self, results):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            compare.print_comparison(results, ["burst-50-issues"])
        return out.getvalue()

    def test_margin_is_the_paired_t_interval(self):
        self.assertAlmostEqual(compare.margin95([1, 2, 3, 4]), 3.182 * 1.2909944 / 2, places=4)

    def test_pairs_follow_the_round_so_drift_between_rounds_cancels(self):
        change, margin, _ = compare.judge(compare.paired(rounds((100, 110), (200, 220), (50, 55)), "burst-50-issues", ROWS), "higher")
        self.assertAlmostEqual(change, 10)
        self.assertAlmostEqual(margin, 0, places=6)

    def test_an_invalid_run_leaves_out_the_same_pass_of_the_other_version(self):
        results = {(0, "base", "w", 0): run(100), (0, "head", "w", 0): run(999, ["dropped rows"]), (0, "base", "w", 1): run(300), (0, "head", "w", 1): run(330)}
        self.assertEqual(compare.paired(results, "w", ROWS), [(300, 330)])

    def test_a_run_beside_other_work_is_marked_whatever_its_result(self):
        results = {(0, "base", "w", 0): run(100, elsewhere_s=8, took_s=5), (0, "head", "w", 0): run(100, elsewhere_s=28, took_s=5),
                   (1, "base", "w", 0): run(40, elsewhere_s=9, took_s=5), (1, "head", "w", 0): {"invalid": ["failed"]}}
        compare.mark_disturbed(results)
        self.assertEqual([compare.uncounted(r) for r in results.values()], [[], ["disturbed: other work used 4.0 CPUs"], [], ["failed"]])
        self.assertEqual(compare.paired(results, "w", ROWS), [])

    def test_a_round_without_a_valid_pair_does_not_count(self):
        results = rounds((100, 101), (100, 102), workload="w") | {(2, "base", "w", 0): run(100), (2, "head", "w", 0): {"invalid": ["failed"]}}
        self.assertEqual(len(compare.paired(results, "w", ROWS)), 2)

    def test_the_verdict_follows_the_direction_of_the_metric(self):
        up, down, noisy = [(100, 110), (100, 111), (100, 109)], [(100, 90), (100, 89), (100, 91)], [(100, 110), (100, 91), (100, 103)]
        self.assertEqual(compare.judge(up, "higher")[2], "head looks better, repeat to confirm")
        self.assertEqual(compare.judge(up, "lower")[2], "head looks WORSE, repeat to confirm")
        self.assertEqual(compare.judge(down, "higher")[2], "head looks WORSE, repeat to confirm")
        self.assertEqual(compare.judge(down, "lower")[2], "head looks better, repeat to confirm")
        self.assertEqual(compare.judge(noisy, "higher")[2], "no change beyond the margin")

    def test_one_round_has_no_margin(self):
        self.assertEqual(compare.judge([(100, 200)], "higher"), (None, None, "not enough valid rounds"))

    def test_uncounted_runs_and_rejected_envelopes_are_printed(self):
        results = rounds((100, 100), (100, 100), (100, 100))
        results[1, "head", "burst-50-issues", 0] = run(50, ["dropped rows"])
        results[2, "head", "burst-50-issues", 0]["statuses"] = {"429": 7}
        text = self.printed(results)
        self.assertIn("NOT COUNTED: 1 of 6 runs", text)
        self.assertIn("round 2 head burst-50-issues pass 1: dropped rows", text)
        self.assertIn("head rejected 7 envelopes", text)

    def test_a_workload_with_no_valid_run_is_still_listed(self):
        self.assertIn("not enough valid rounds", self.printed({(0, "base", "burst-50-issues", 0): {"invalid": ["failed"]}}))


if __name__ == "__main__":
    unittest.main()
