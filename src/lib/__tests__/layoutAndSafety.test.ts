import { describe, expect, it } from "vitest";
import {
  applyLayoutPresetPreservingLeaves,
  collectLeaves,
  createPresetLayout,
  removePaneNode,
  splitPaneNode,
  updateLeaf,
  updateSplitRatio,
} from "../layoutTree";
import { detectDestructiveCommand } from "../broadcastSafety";

describe("Terminal Split-Pane Tree Engine", () => {
  it("creates 1, 2, 4, and 8 pane preset layouts accurately", () => {
    expect(collectLeaves(createPresetLayout(1))).toHaveLength(1);
    expect(collectLeaves(createPresetLayout(2))).toHaveLength(2);
    expect(collectLeaves(createPresetLayout(4))).toHaveLength(4);
    expect(collectLeaves(createPresetLayout(8))).toHaveLength(8);
  });

  it("splits and removes panes while collapsing empty parent splits", () => {
    const root = createPresetLayout(1);
    const firstId = collectLeaves(root)[0].id;
    const { tree: twoPanes, createdLeaf } = splitPaneNode(root, firstId, "horizontal");
    expect(collectLeaves(twoPanes)).toHaveLength(2);

    const collapsed = removePaneNode(twoPanes, createdLeaf.id);
    expect(collapsed).not.toBeNull();
    expect(collectLeaves(collapsed)).toHaveLength(1);
    expect(collectLeaves(collapsed)[0].id).toBe(firstId);
  });

  it("preserves connected terminal leaves when expanding from 2 to 4 panes", () => {
    let twoPanes = createPresetLayout(2);
    const leaves = collectLeaves(twoPanes);
    twoPanes = updateLeaf(twoPanes, leaves[0].id, (l) => ({
      ...l,
      ptyId: "pty-server-1",
      status: "connected",
      title: "prod-db-01",
    }));

    const fourPanes = applyLayoutPresetPreservingLeaves(twoPanes, 4);
    const updatedLeaves = collectLeaves(fourPanes);
    expect(updatedLeaves).toHaveLength(4);
    expect(updatedLeaves[0].ptyId).toBe("pty-server-1");
    expect(updatedLeaves[0].title).toBe("prod-db-01");
  });

  it("clamps split ratio within safe readable bounds", () => {
    const twoPanes = createPresetLayout(2);
    if (twoPanes.kind !== "split") throw new Error("Expected split");
    const clampedHigh = updateSplitRatio(twoPanes, twoPanes.id, 0.98);
    expect(clampedHigh.kind === "split" && clampedHigh.ratio).toBe(0.85);
    const clampedLow = updateSplitRatio(twoPanes, twoPanes.id, 0.02);
    expect(clampedLow.kind === "split" && clampedLow.ratio).toBe(0.15);
  });
});

describe("Broadcast Input Destructive Safety Detector", () => {
  it("flags destructive operations accurately", () => {
    expect(detectDestructiveCommand("rm -rf /var/lib/postgresql").isDestructive).toBe(true);
    expect(detectDestructiveCommand("sudo reboot").isDestructive).toBe(true);
    expect(detectDestructiveCommand("mkfs.ext4 /dev/sdb1").isDestructive).toBe(true);
    expect(detectDestructiveCommand("systemctl stop sshd").isDestructive).toBe(true);
  });

  it("allows normal administrative and diagnostic commands without false positives", () => {
    expect(detectDestructiveCommand("ls -la /var/log").isDestructive).toBe(false);
    expect(detectDestructiveCommand("systemctl status nginx").isDestructive).toBe(false);
    expect(detectDestructiveCommand("df -h && free -m").isDestructive).toBe(false);
    expect(detectDestructiveCommand("docker ps").isDestructive).toBe(false);
  });
});
