# EC2 Alarm Reporting Dashboard

A web dashboard (HTML/CSS/JS) that shows live EC2 CPU usage, CloudWatch alarm
state, and SNS notification stats, backed by a small Node.js/Express API.

```
EC2 (CPU) → CloudWatch (metric + alarm) → SNS (email alert)
                     ↑
                     | AWS SDK calls
                     |
              backend/server.js (Express API)
                     ↑
                     | fetch() every 5s
                     |
        frontend/index.html + script.js (dashboard)
```

The browser never talks to AWS directly and never holds AWS credentials.
All AWS calls happen in the backend.

## Project structure

```
backend/
  server.js         Express API (talks to AWS)
  package.json
  .env.example       Copy to .env and fill in
frontend/
  index.html         Dashboard page
  style.css
  script.js          Polls the backend API
```

---

## Part 1 — Set up AWS (console steps)

### 1. Note your EC2 instance ID

EC2 → Instances → select your instance → copy the **Instance ID**
(e.g. `i-0123456789abcdef0`). CPUUtilization is published to CloudWatch
automatically for every EC2 instance, no agent required (5-minute
resolution by default; enable "detailed monitoring" on the instance for
1-minute resolution).

### 2. Create an SNS topic + email subscription

1. Open **SNS** → **Topics** → **Create topic**.
   - Type: **Standard**
   - Name: e.g. `ec2-cpu-alerts`
   - Create topic, then copy its **ARN**.
2. Inside the topic, **Create subscription**.
   - Protocol: **Email**
   - Endpoint: your email address
3. Check your inbox and click **Confirm subscription**. Until you confirm,
   SNS will not deliver anything.

### 3. Create a CloudWatch alarm on CPUUtilization

1. Open **CloudWatch** → **Alarms** → **Create alarm**.
2. **Select metric** → EC2 → Per-Instance Metrics → find your instance →
   `CPUUtilization`.
3. Condition: **Static**, threshold type **Greater**, e.g. `> 80` for
   `1` datapoint within `5 minutes` (adjust to taste).
4. Notification: **In alarm** → select the SNS topic you created above.
5. Name the alarm something memorable, e.g. `high-cpu-alarm`. You'll put
   this exact name in `.env` later.
6. Create the alarm.

Test it later by stressing the CPU (see "End-to-end test" below) — you
should get an email and see the dashboard flip to ALARM.

### 4. Create an IAM user for the backend (local development)

The backend needs read-only access to CloudWatch/EC2 metrics and alarms.

1. Open **IAM** → **Users** → **Create user** (e.g. `dashboard-backend`).
   Do **not** enable console access — this is a programmatic-only user.
2. Attach a custom inline policy (JSON):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "cloudwatch:GetMetricStatistics",
        "cloudwatch:DescribeAlarms",
        "cloudwatch:DescribeAlarmHistory",
        "cloudwatch:ListMetrics",
        "ec2:DescribeInstances"
      ],
      "Resource": "*"
    }
  ]
}
```

3. Go to the user → **Security credentials** → **Create access key**
   → choose "Local code" / "Application running outside AWS" → copy the
   **Access key ID** and **Secret access key**. You'll only see the
   secret once.

> **Production note:** If you later deploy the backend onto an EC2
> instance, ECS task, or Lambda, attach the same permissions as an
> **IAM role** to that resource instead of using access keys. Delete the
> `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` lines from `.env` in that
> case — the AWS SDK will pick up the role automatically.

---

## Part 2 — Run it locally in VS Code

### 1. Install Node.js

Download and install Node.js LTS from nodejs.org if you don't have it.
Verify in a VS Code terminal:

```powershell
node -v
npm -v
```

### 2. Configure and start the backend

```powershell
cd backend
npm install
copy .env.example .env
```

Open `backend/.env` and fill in:

```
PORT=5000
AWS_REGION=us-east-1
EC2_INSTANCE_ID=i-0123456789abcdef0
CLOUDWATCH_ALARM_NAME=high-cpu-alarm
SNS_TOPIC_ARN=arn:aws:sns:us-east-1:123456789012:ec2-cpu-alerts
AWS_ACCESS_KEY_ID=your-access-key-id
AWS_SECRET_ACCESS_KEY=your-secret-access-key
```

Start the server:

```powershell
npm start
```

You should see:

```
Backend API running at http://localhost:5000
```

Verify it works by opening `http://localhost:5000/api/status` in a
browser — you should get JSON back with your instance's CPU and alarm
state.

### 3. Open the frontend

Easiest option: install the **Live Server** extension in VS Code, then
right-click `frontend/index.html` → **Open with Live Server**. It will
open something like `http://127.0.0.1:5500`.

The dashboard will call `http://localhost:5000` (set at the top of
`frontend/script.js` as `API_BASE`). Change that value if your backend
runs on a different host or port.

With both running, the page should show live CPU%, instance state, alarm
state, and alarm history, refreshing every 5 seconds.

---

## End-to-end test

1. SSH/connect into your EC2 instance and generate CPU load, e.g. on
   Amazon Linux:
   ```bash
   sudo amazon-linux-extras install epel -y
   sudo yum install -y stress
   stress --cpu 4 --timeout 300
   ```
   (On other distros, install `stress` or `stress-ng` via your package
   manager, or run a simple busy-loop script.)
2. Watch the dashboard: CPU% should climb, and once it crosses your
   alarm threshold for the configured period, **Alarm Status** flips to
   `ALARM` and a new entry appears in **Alarm History**.
3. Check your email — SNS should deliver the alert.
4. Stop the stress test; after the evaluation period the alarm returns
   to `OK`.

---

## Security notes

- AWS credentials live **only** in `backend/.env`, which is gitignored.
  Never put access keys in `frontend/script.js`, HTML, or any code that
  runs in the browser.
- The IAM policy above is read-only — the backend cannot start/stop
  instances, change alarms, or publish to SNS.
- If you deploy this publicly, put the backend behind HTTPS and restrict
  CORS in `backend/server.js` to your actual frontend origin instead of
  allowing all origins.

## Optional next steps

- Deploy the backend to an EC2 instance/Elastic Beanstalk with an IAM
  role attached (no access keys needed).
- Host the frontend as a static site on S3 + CloudFront.
- Add more metrics (memory, disk, network) if you install the CloudWatch
  agent on the instance.




\\

These values come from different places in AWS. **You don't need to get all of them from one place.**

| Variable                    | Where to get it                                                                |
| --------------------------- | ------------------------------------------------------------------------------ |
| `PORT=5000`                 | You choose it. Keep `5000` if your app uses port 5000.                         |
| `AWS_REGION=us-east-1`      | Choose your AWS region, e.g. `ap-south-1` for Mumbai.                          |
| `EC2_INSTANCE_ID=...`       | AWS Console → **EC2 → Instances → Instance ID**                                |
| `CLOUDWATCH_ALARM_NAME=...` | AWS Console → **CloudWatch → Alarms → Alarm name**                             |
| `SNS_TOPIC_ARN=...`         | AWS Console → **SNS → Topics → your topic → ARN**                              |
| `AWS_ACCESS_KEY_ID=your-access-key-id`     | AWS Console → **IAM → Users → Security credentials → Access keys**             |
| `AWS_SECRET_ACCESS_KEY=your-secret-access-key` | Generated together with the access key; shown **only when the key is created** |

### If you're using AWS Mumbai

Since you're likely working from Pune, you can use Mumbai:

```env
PORT=5000
AWS_REGION=ap-south-1
EC2_INSTANCE_ID=i-xxxxxxxxxxxxxxxxx
CLOUDWATCH_ALARM_NAME=high-cpu-alarm
SNS_TOPIC_ARN=arn:aws:sns:ap-south-1:YOUR_ACCOUNT_ID:ec2-cpu-alerts
AWS_ACCESS_KEY_ID=your-access-key-id
AWS_SECRET_ACCESS_KEY=your-secret-access-key
```

### 1. Get EC2 Instance ID

Go to **AWS Console → EC2 → Instances**.

You'll see something like:

```text
Instance ID
i-0123456789abcdef0
```

Copy that value.

### 2. Get/create CloudWatch Alarm

Go to:

**CloudWatch → Alarms → Create alarm**

Select your EC2 instance and choose a metric such as:

```text
EC2 → Per-Instance Metrics → CPUUtilization
```

Set your threshold, for example:

```text
CPUUtilization > 80%
```

Give it the name:

```text
high-cpu-alarm
```

Then:

```env
CLOUDWATCH_ALARM_NAME=high-cpu-alarm
```

### 3. Get SNS Topic ARN

Go to:

**SNS → Topics**

Create a topic, for example:

```text
ec2-cpu-alerts
```

After creating it, AWS gives you an ARN similar to:

```text
arn:aws:sns:ap-south-1:123456789012:ec2-cpu-alerts
```

Copy the **actual ARN** into:

```env
SNS_TOPIC_ARN=arn:aws:sns:ap-south-1:123456789012:ec2-cpu-alerts
```

### 4. Get Access Key ID and Secret Access Key

Go to:

**IAM → Users → your user → Security credentials → Access keys → Create access key**

AWS will provide:

```text
Access key ID: AKIA...
Secret access key: ...
```

Put them in:

```env
AWS_ACCESS_KEY_ID=your-access-key-id
AWS_SECRET_ACCESS_KEY=your-secret-access-key
```

**Important:** Never send your real `AWS_SECRET_ACCESS_KEY` here or upload it to GitHub. If you've already exposed a real secret key publicly, deactivate/delete it immediately and create a new one.

If you're building a **Python Flask application that monitors EC2 CPU → CloudWatch → SNS**, I can also give you the **complete AWS setup + Python code + `.env` file** step by step.
#   a w s - c l o u d w a t c h -  
 