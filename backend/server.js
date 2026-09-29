import "dotenv/config";
import express from "express";
import cors from "cors";
import {
  CloudWatchClient,
  GetMetricStatisticsCommand,
  DescribeAlarmsCommand,
  DescribeAlarmHistoryCommand,
} from "@aws-sdk/client-cloudwatch";
import { EC2Client, DescribeInstancesCommand } from "@aws-sdk/client-ec2";

const PORT = process.env.PORT || 5000;
const REGION = process.env.AWS_REGION || "us-east-1";
const INSTANCE_ID = process.env.EC2_INSTANCE_ID;
const ALARM_NAME = process.env.CLOUDWATCH_ALARM_NAME;
const SNS_TOPIC_ARN = process.env.SNS_TOPIC_ARN;

if (!INSTANCE_ID || !ALARM_NAME) {
  console.warn(
    "[warn] EC2_INSTANCE_ID and/or CLOUDWATCH_ALARM_NAME are not set in .env — /api/status will fail until they are."
  );
}

// The SDK automatically picks up credentials from environment variables
// (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY) or, if the backend is running
// on EC2/ECS/Lambda with an attached IAM role, from that role. No explicit
// credentials object is needed here.
const cwClient = new CloudWatchClient({ region: REGION });
const ec2Client = new EC2Client({ region: REGION });

const app = express();
app.use(cors());

app.get("/api/status", async (req, res) => {
  try {
    const now = new Date();
    const requestedHours = Number(req.query.range);
    const rangeHours = [1, 6, 12, 24].includes(requestedHours) ? requestedHours : 1;
    const rangeStart = new Date(now.getTime() - rangeHours * 60 * 60 * 1000);

    const [cpuData, instanceData, alarmData] = await Promise.all([
      cwClient.send(
        new GetMetricStatisticsCommand({
          Namespace: "AWS/EC2",
          MetricName: "CPUUtilization",
          Dimensions: [{ Name: "InstanceId", Value: INSTANCE_ID }],
          StartTime: rangeStart,
          EndTime: now,
          Period: 300,
          Statistics: ["Average"],
        })
      ),
      ec2Client.send(
        new DescribeInstancesCommand({ InstanceIds: [INSTANCE_ID] })
      ),
      cwClient.send(
        new DescribeAlarmsCommand({ AlarmNames: [ALARM_NAME] })
      ),
    ]);

    const cpuPoints = (cpuData.Datapoints || []).sort(
      (a, b) => new Date(b.Timestamp) - new Date(a.Timestamp)
    );
    const latestPoint = cpuPoints[0];

    const instance =
      instanceData.Reservations?.[0]?.Instances?.[0] || null;

    const alarm = alarmData.MetricAlarms?.[0] || null;

    res.json({
      instanceId: INSTANCE_ID,
      instanceState: instance?.State?.Name || "unknown",
      region: REGION,
      instanceType: instance?.InstanceType || null,
      cpuCores: instance?.CpuOptions?.CoreCount ?? null,
      architecture: instance?.Architecture || null,
      launchTime: instance?.LaunchTime || null,
      cpu: latestPoint ? Math.round(latestPoint.Average * 10) / 10 : null,
      cpuTimestamp: latestPoint ? latestPoint.Timestamp : null,
      rangeHours,
      cpuHistory: cpuPoints.reverse().map((point) => ({
        timestamp: point.Timestamp,
        value: Math.round(point.Average * 10) / 10,
      })),
      alarmName: ALARM_NAME,
      alarmState: alarm?.StateValue || "UNKNOWN",
      alarmReason: alarm?.StateReason || null,
      alarmUpdated: alarm?.StateUpdatedTimestamp || null,
      threshold: alarm?.Threshold ?? null,
      alarmMetric: alarm?.MetricName || "CPUUtilization",
      periodSeconds: alarm?.Period ?? null,
    });
  } catch (err) {
    console.error("GET /api/status failed:", err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/history", async (req, res) => {
  try {
    const history = await cwClient.send(
      new DescribeAlarmHistoryCommand({
        AlarmName: ALARM_NAME,
        HistoryItemType: "StateUpdate",
        MaxRecords: 100,
      })
    );

    const items = (history.AlarmHistoryItems || []).map((item) => ({
      timestamp: item.Timestamp,
      summary: item.HistorySummary,
    }));

    res.json(items);
  } catch (err) {
    console.error("GET /api/history failed:", err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/notifications", async (req, res) => {
  if (!SNS_TOPIC_ARN) {
    return res.json({ delivered: null, topicName: null, note: "SNS_TOPIC_ARN not configured" });
  }

  try {
    const topicName = SNS_TOPIC_ARN.split(":").pop();
    const now = new Date();
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const data = await cwClient.send(
      new GetMetricStatisticsCommand({
        Namespace: "AWS/SNS",
        MetricName: "NumberOfNotificationsDelivered",
        Dimensions: [{ Name: "TopicName", Value: topicName }],
        StartTime: oneDayAgo,
        EndTime: now,
        Period: 86400,
        Statistics: ["Sum"],
      })
    );

    const total = (data.Datapoints || []).reduce(
      (sum, dp) => sum + (dp.Sum || 0),
      0
    );

    res.json({ delivered: total, topicName });
  } catch (err) {
    console.error("GET /api/notifications failed:", err);
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Backend API running at http://localhost:${PORT}`);
});
